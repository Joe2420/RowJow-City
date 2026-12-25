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

  async complete(req: ModelRequest): Promise<ModelResult> {
    const model = req.model || this.model;
    const res = await this.client.beta.messages.create({
      model,
      max_tokens: req.maxTokens,
      ...(HAS_SERVER_FALLBACK.test(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
      messages: withCacheBreak(req.messages, req.cacheChars),
      output_config: {
        effort: req.effort,
        ...(req.jsonSchema ? { format: { type: "json_schema", schema: req.jsonSchema } } : {}),
      },
    });
    if (res.stop_reason === "refusal") {
      const d = res.stop_details;
      throw new ModelUnavailable(`The model declined (${d?.category ?? "no category"}).`, { model: res.model, usage: res.usage }, true);
    }
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    return { id: res.id, model: res.model, text, stopReason: res.stop_reason, usage: res.usage };
  }
}

export const disabledModel: ModelClient = {
  enabled: false,
  model: "none",
  complete: async () => {
    throw new ModelUnavailable("No model is configured (set ANTHROPIC_API_KEY for the Town API).");
  },
};
