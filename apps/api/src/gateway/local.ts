import type { ModelRequest, ModelResult } from "./model.js";
import { freemem } from "node:os";
import { Agent, fetch as undiciFetch } from "undici";

/**
 * The free model on the owner's PC (Ollama), used for the first try of basic work
 * (joe, 24 Dec 2026: "for basic tasks a free local agent ... and only necessary API calls").
 * It costs nothing, so it also keeps working when the month's Claude budget is used up.
 * It shares the 6 GB graphics card with the video studio, and the two don't fit on it together
 * (30 Dec 2026: qwen3:8b alone gets 27 of its 37 layers on the card). While ComfyUI is rendering,
 * the model thinks on the processor alone, so the agents go on beside the video. Without enough
 * free memory for that it is "busy" and the agent waits, instead of slowing the render down.
 */
export interface LocalModel {
  readonly enabled: boolean;
  /** As the cost log names it, e.g. "ollama/qwen3:8b". */
  readonly model: string;
  /** True while a video render has the graphics card and there is no memory to think on the processor. */
  busy(): Promise<boolean>;
  complete(req: ModelRequest): Promise<ModelResult>;
}

/** Ollama is not there (not installed, not started): the Town uses Claude instead. */
export class LocalDown extends Error {}
/** Ollama answered, but not usefully (error, empty or broken JSON): the Town uses Claude instead. */
export class LocalFailed extends Error {}

export const noLocal: LocalModel = {
  enabled: false,
  model: "none",
  busy: async () => false,
  complete: async () => { throw new LocalDown("No local model is set up."); },
};

/** Room for the prompt and the answer: about 3 characters a token, rounded up, within what the card can hold. */
export function contextFor(inputChars: number, maxTokens: number, cap = 32_768): number {
  const need = Math.ceil(inputChars / 3) + maxTokens + 512;
  return Math.min(cap, Math.max(4096, Math.ceil(need / 1024) * 1024));
}

/**
 * Node's built-in fetch gives up after 5 minutes without response headers, and Ollama sends
 * none until a non-streamed answer is complete. A long report on a 6 GB card takes longer,
 * so the local model gets its own connection without those limits; our own timeout still applies.
 */
let patient: Agent | undefined;
const patientFetch = ((url: string | URL, init?: RequestInit) =>
  undiciFetch(url, { ...(init as object), dispatcher: (patient ??= new Agent({ headersTimeout: 0, bodyTimeout: 0 })) })) as unknown as typeof fetch;

export function ollamaModel(baseUrl: string, model: string, opts: { comfyUrl?: string | undefined; fetchImpl?: typeof fetch; timeoutMs?: number; maxContext?: number;
  /** Work on the processor while the card renders, with this many threads, when at least this much memory is free. */
  processor?: { minFreeGb: number; threads: number } | undefined; freeGb?: () => number } = {}): LocalModel {
  const f = opts.fetchImpl ?? patientFetch;
  const freeGb = opts.freeGb ?? (() => freemem() / 2 ** 30);
  /** Answers being made on the processor: the model is in memory already, so the next one needs no more room. */
  let thinking = 0;
  const rendering = async () => {
    if (!opts.comfyUrl) return false;
    try {
      const q = (await (await f(new URL("/queue", opts.comfyUrl).toString(), { signal: AbortSignal.timeout(3000) })).json()) as { queue_running?: unknown[]; queue_pending?: unknown[] };
      return (q.queue_running?.length ?? 0) + (q.queue_pending?.length ?? 0) > 0;
    } catch {
      return false; // ComfyUI isn't running, so nothing is rendering
    }
  };
  return {
    enabled: true,
    model: `ollama/${model}`,
    async busy() {
      if (!(await rendering())) return false;
      return !opts.processor || (thinking === 0 && freeGb() < opts.processor.minFreeGb);
    },
    async complete(req) {
      const chars = req.system.length + req.messages.reduce((n, m) => n + m.content.length, 0);
      let res: Response;
      const alone = opts.processor && (await rendering()) ? { num_gpu: 0, num_thread: opts.processor.threads } : null;
      if (alone) thinking++;
      try {
        res = await f(new URL("/api/chat", baseUrl).toString(), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model, stream: false, think: false, keep_alive: "2m",
            ...(req.jsonSchema ? { format: req.jsonSchema } : {}),
            options: { temperature: 0.3, num_ctx: contextFor(chars, req.maxTokens, opts.maxContext), num_predict: req.maxTokens, ...alone },
            messages: [{ role: "system", content: req.system }, ...req.messages],
          }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 20 * 60_000),
        });
      } catch (e) {
        if ((e as Error).name === "TimeoutError") throw new LocalFailed("The local model took too long.");
        throw new LocalDown(`The local model is not reachable: ${(e as Error).message}`);
      } finally {
        if (alone) thinking--;
      }
      if (res.status === 404) throw new LocalDown(`The local model "${model}" is not installed (ollama pull ${model}).`);
      if (!res.ok) throw new LocalFailed(`The local model answered ${res.status}.`);
      const body = (await res.json()) as { message?: { content?: string }; prompt_eval_count?: number; eval_count?: number; done_reason?: string };
      const text = (body.message?.content ?? "").trim();
      if (!text) throw new LocalFailed("The local model gave an empty answer.");
      if (req.jsonSchema) {
        try { JSON.parse(text); } catch { throw new LocalFailed("The local model's answer was not valid JSON."); }
      }
      if (body.done_reason === "length") throw new LocalFailed("The local model's answer was cut off.");
      return {
        id: `local-${Date.now().toString(36)}`, model: `ollama/${model}`, text, stopReason: body.done_reason ?? "stop",
        usage: { input_tokens: body.prompt_eval_count ?? 0, output_tokens: body.eval_count ?? 0 },
      };
    },
  };
}
