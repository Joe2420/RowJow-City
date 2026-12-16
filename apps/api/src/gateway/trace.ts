import { createHash, randomBytes } from "node:crypto";

/**
 * Optional run tracing with Langfuse (MIT core, self-hosted). When it is on,
 * every model call the gateway makes is sent to Langfuse as a "generation"
 * under one trace per task (or Townhall meeting): model, purpose, tokens,
 * cost, time taken, the prompt and the answer. That shows where a task's
 * money and steps went. It is off unless LANGFUSE_URL and both keys are set
 * (`pnpm langfuse:up` writes them to .rowjow/langfuse/town.env).
 *
 * Sends OpenTelemetry (OTLP/JSON) to /api/public/otel/v1/traces, batched in
 * the background. A Langfuse that is down never slows or breaks a call: the
 * batch is dropped after a short timeout.
 */

export interface ModelSpan {
  agentId: string;
  taskId?: string | null;
  meetingId?: string | null;
  purpose: string;
  model: string;
  start: number;
  end: number;
  usage: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
  costUsd: number;
  input?: unknown;
  output?: string | null;
  error?: string | null;
  /** A light-model call that was declined and redone on the main model. */
  declined?: boolean;
}

export interface Tracer {
  readonly enabled: boolean;
  record(span: ModelSpan): void;
  flush(): Promise<void>;
}

export const noTracer: Tracer = { enabled: false, record: () => {}, flush: async () => {} };

const MAX_FIELD = 20_000;
const BATCH = 20;

type Attr = { key: string; value: { stringValue: string } | { intValue: string } | { doubleValue: number } | { boolValue: boolean } };
const s = (key: string, v: string): Attr => ({ key, value: { stringValue: v } });

function cap(v: unknown): string {
  const text = typeof v === "string" ? v : JSON.stringify(v);
  return text.length > MAX_FIELD ? `${text.slice(0, MAX_FIELD)}... (cut, ${text.length} characters)` : text;
}

const nanos = (ms: number) => `${BigInt(Math.round(ms)) * 1_000_000n}`;

/** One trace per task or meeting, so its calls line up in one view. */
export function traceIdFor(span: Pick<ModelSpan, "taskId" | "meetingId" | "agentId">): string {
  const key = span.taskId ? `task:${span.taskId}` : span.meetingId ? `meeting:${span.meetingId}` : `agent:${span.agentId}`;
  return createHash("sha256").update(key).digest("hex").slice(0, 32);
}

export function toOtlp(spans: readonly ModelSpan[], service = "rowjow-town"): unknown {
  return {
    resourceSpans: [{
      resource: { attributes: [s("service.name", service)] },
      scopeSpans: [{
        scope: { name: "rowjow-gateway", version: "1" },
        spans: spans.map((x) => {
          const session = x.taskId ?? x.meetingId ?? null;
          const attrs: Attr[] = [
            s("langfuse.observation.type", "generation"),
            s("langfuse.observation.model.name", x.model),
            s("langfuse.observation.usage_details", JSON.stringify({
              input: x.usage.input, output: x.usage.output,
              ...(x.usage.cacheRead ? { cache_read_input_tokens: x.usage.cacheRead } : {}),
              ...(x.usage.cacheWrite ? { cache_creation_input_tokens: x.usage.cacheWrite } : {}),
            })),
            s("langfuse.observation.cost_details", JSON.stringify({ total: Number(x.costUsd.toFixed(6)) })),
            s("langfuse.trace.name", x.taskId ? `task ${x.taskId}` : x.meetingId ? `townhall ${x.meetingId}` : "agent call"),
            s("langfuse.user.id", x.agentId),
            s("langfuse.observation.metadata.purpose", x.purpose),
            ...(session ? [s("langfuse.session.id", session)] : []),
            ...(x.input !== undefined ? [s("langfuse.observation.input", cap(x.input))] : []),
            ...(x.output ? [s("langfuse.observation.output", cap(x.output))] : []),
            ...(x.error ? [s("langfuse.observation.level", "ERROR"), s("langfuse.observation.status_message", cap(x.error))] : []),
            ...(x.declined ? [s("langfuse.observation.level", "WARNING"), s("langfuse.observation.status_message", "declined by the light model, redone on the main model")] : []),
          ];
          return {
            traceId: traceIdFor(x),
            spanId: randomBytes(8).toString("hex"),
            name: x.purpose,
            kind: 3,
            startTimeUnixNano: nanos(x.start),
            endTimeUnixNano: nanos(Math.max(x.end, x.start)),
            attributes: attrs,
            status: x.error ? { code: 2, message: x.error.slice(0, 200) } : { code: 1 },
          };
        }),
      }],
    }],
  };
}

export function langfuseTracer(cfg: { url: string; publicKey: string; secretKey: string }, opts: { fetchImpl?: typeof fetch; flushMs?: number; log?: (m: string) => void } = {}): Tracer {
  const f = opts.fetchImpl ?? fetch;
  const endpoint = new URL("/api/public/otel/v1/traces", cfg.url).toString();
  const auth = `Basic ${Buffer.from(`${cfg.publicKey}:${cfg.secretKey}`).toString("base64")}`;
  let queue: ModelSpan[] = [];
  let timer: NodeJS.Timeout | null = null;
  let warned = false;
  let sending: Promise<void> = Promise.resolve();

  const send = async (batch: ModelSpan[]) => {
    try {
      const res = await f(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: auth },
        body: JSON.stringify(toOtlp(batch)),
        signal: AbortSignal.timeout(3_000),
      });
      if (!res.ok) throw new Error(`Langfuse answered ${res.status}`);
      warned = false;
    } catch (e) {
      if (!warned) (opts.log ?? console.warn)(`Langfuse tracing skipped a batch: ${(e as Error).message}`);
      warned = true;
    }
  };
  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!queue.length) return sending;
    const batch = queue;
    queue = [];
    sending = sending.then(() => send(batch));
    return sending;
  };
  return {
    enabled: true,
    record(span) {
      queue.push(span);
      if (queue.length >= BATCH) void flush();
      else if (!timer) { timer = setTimeout(() => void flush(), opts.flushMs ?? 5_000); timer.unref?.(); }
    },
    flush,
  };
}
