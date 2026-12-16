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
      messages: req.messages,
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
