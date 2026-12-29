import Anthropic from "@anthropic-ai/sdk";

/** What an agent may ask of a model. The Town, not the agent, picks the model. */
export interface ModelRequest {
  system: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  maxTokens: number;
  effort: "low" | "medium" | "high";
  /** Optional JSON Schema the answer must follow (structured outputs). */
  jsonSchema?: Record<string, unknown> | undefined;
  /** Set by the Town (never the agent): a cheaper model for simple steps. Empty = the main model. */
  model?: string | undefined;
  /**
   * The first that many characters of the first message are the same on the next call of this task
   * (a draft's sources before its revision), so they are cached: the revision reads them at a
   * twentieth of the input price. Empty = only the system prompt is cached.
   */
  cacheChars?: number | undefined;
}

/** Below this, a cache entry costs more to write than it saves (and the API would not cache it anyway). */
export const MIN_CACHE_CHARS = 8_000;

/** The messages as sent: the first message split at cacheChars with a cache breakpoint, when worth it. */
export function withCacheBreak(messages: ModelRequest["messages"], cacheChars?: number) {
  const [first, ...rest] = messages;
  if (!first || !cacheChars || cacheChars < MIN_CACHE_CHARS || cacheChars >= first.content.length) return messages;
  const content = [
    { type: "text" as const, text: first.content.slice(0, cacheChars), cache_control: { type: "ephemeral" as const } },
    { type: "text" as const, text: first.content.slice(cacheChars) },
  ];
  return [{ role: first.role, content }, ...rest];
}

export interface ModelResult {
  id: string;
  model: string;
  text: string;
  stopReason: string | null;
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
}

export interface ModelClient {
  readonly enabled: boolean;
  readonly model: string;
  complete(req: ModelRequest): Promise<ModelResult>;
  /** The provider's batch service: half price, the answer comes later. */
  readonly batch?: BatchModel;
}

/** What came back: an answer (or a refusal, which is billed too), or why there is none (not billed). */
export type BatchAnswer = { result: ModelResult; refused: boolean } | { error: string };
export interface BatchModel {
  /** Sends one call and gives the provider's id for it. */
  submit(req: ModelRequest): Promise<string>;
  /** Null while the answer is on its way. */
  collect(id: string): Promise<BatchAnswer | null>;
}

export class ModelUnavailable extends Error {
  /** A declined call is still billed: what it used, so the Town can book it. */
  constructor(message: string, readonly spent?: { model: string; usage: ModelResult["usage"] }, readonly refusal = false) {
    super(message);
  }
}

/** Why the provider answers nobody: no money left, key refused, model gone, too busy, or no connection. */
export type ProviderCause = "credit" | "key" | "model" | "busy" | "offline";
const SPEND_CODES = new Set(["enforced_spend_limit_reached", "contract_spend_limit_reached", "linked_organization_spend_limit_reached", "linked_organization_billing_unavailable"]);

/**
 * Whether a failed call means that no agent can work for now, in plain words.
 * Null when it may be about this one request (too long, a one-off error, a
 * timeout): then the task is tried again and parked, as for any other failure.
 */
export function providerProblem(e: unknown): { cause: ProviderCause; detail: string } | null {
  if (e instanceof Anthropic.APIConnectionTimeoutError) return null;
  if (e instanceof Anthropic.APIConnectionError) return { cause: "offline", detail: "Anthropic can't be reached. Is the internet on?" };
  if (!(e instanceof Anthropic.APIError)) return null;
  if (e.status === 402 || e.type === "billing_error" || SPEND_CODES.has(e.errorCode ?? "")) return { cause: "credit", detail: "The Anthropic account has no credit left, or reached its own spend limit." };
  if (e.status === 401 || e.status === 403) return { cause: "key", detail: "Anthropic refused the Town's API key." };
  if (e.status === 404) return { cause: "model", detail: "Anthropic doesn't know the model that the Town asked for." };
  if (e.status === 429 || e.status === 529 || e.type === "overloaded_error") return { cause: "busy", detail: "Anthropic is too busy to answer right now." };
  return null;
}

const resultOf = (m: { id: string; model: string; content: Array<{ type: string; text?: string }>; stop_reason: string | null; usage: ModelResult["usage"] }): ModelResult =>
  ({ id: m.id, model: m.model, text: m.content.map((b) => (b.type === "text" ? b.text ?? "" : "")).join(""), stopReason: m.stop_reason, usage: m.usage });

/** Above this many tokens the answer is streamed: the SDK refuses a plain call that could take over ten minutes. */
const STREAM_ABOVE = 16_000;

/** Models that take server-side fallbacks (a safety decline is retried on another model inside the call). */
const HAS_SERVER_FALLBACK = /^claude-(opus-5-5|opus-5|sonnet-5-5|fable-5)/;

/**
 * Anthropic Messages API. The key lives only in the Town API's environment;
 * agents never see it. Server-side fallbacks are on, so a safety decline on
 * the main model is retried on a fallback model inside the same call.
 */
export class AnthropicModel implements ModelClient {
  readonly enabled = true;
  private readonly client: Anthropic;
  constructor(readonly model: string, apiKey?: string) {
    this.client = new Anthropic(apiKey ? { apiKey } : {});
  }

  // No server-side fallback in a batch, and no cache: the next call mostly comes after the cache is gone, and writing it costs extra.
  readonly batch: BatchModel = {
    submit: async (req) => (await this.client.messages.batches.create({
      requests: [{
        custom_id: "call",
        params: {
          model: req.model || this.model, max_tokens: req.maxTokens, system: req.system, messages: req.messages,
          output_config: { effort: req.effort, ...(req.jsonSchema ? { format: { type: "json_schema", schema: req.jsonSchema } } : {}) },
        },
      }],
    })).id,
    collect: async (id) => {
      try {
        if ((await this.client.messages.batches.retrieve(id)).processing_status !== "ended") return null;
        for await (const { result } of await this.client.messages.batches.results(id)) {
          if (result.type === "errored") return { error: `${result.error.error.type}: ${result.error.error.message}` };
          if (result.type !== "succeeded") return { error: `The call was ${result.type} before it was answered.` };
          return { result: resultOf(result.message), refused: result.message.stop_reason === "refusal" };
        }
        return { error: "The batch came back empty." };
      } catch (e) {
        // Gone for this key (another workspace, or too old): it will never come.
        if (e instanceof Anthropic.NotFoundError) return { error: "Anthropic no longer has this call." };
        throw e;
      }
    },
  };

  async complete(req: ModelRequest): Promise<ModelResult> {
    const model = req.model || this.model;
    const params = {
      model,
      max_tokens: req.maxTokens,
      ...(HAS_SERVER_FALLBACK.test(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
      messages: withCacheBreak(req.messages, req.cacheChars),
      output_config: {
        effort: req.effort,
        ...(req.jsonSchema ? { format: { type: "json_schema" as const, schema: req.jsonSchema } } : {}),
      },
    } satisfies Anthropic.Beta.MessageCreateParamsNonStreaming;
    const res = req.maxTokens > STREAM_ABOVE ? await this.client.beta.messages.stream(params).finalMessage() : await this.client.beta.messages.create(params);
    if (res.stop_reason === "refusal") {
      const d = res.stop_details;
      throw new ModelUnavailable(`The model declined (${d?.category ?? "no category"}).`, { model: res.model, usage: res.usage }, true);
    }
    return resultOf(res);
  }
}

export const disabledModel: ModelClient = {
  enabled: false,
  model: "none",
  complete: async () => {
    throw new ModelUnavailable("No model is configured (set ANTHROPIC_API_KEY for the Town API).");
  },
};
