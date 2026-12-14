import Anthropic from "@anthropic-ai/sdk";

/** What an agent may ask of a model. The Town, not the agent, picks the model. */
export interface ModelRequest {
  system: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  maxTokens: number;
  effort: "low" | "medium" | "high";
  /** Optional JSON Schema the answer must follow (structured outputs). */
  jsonSchema?: Record<string, unknown> | undefined;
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

export class ModelUnavailable extends Error {}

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
    const res = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: req.maxTokens,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
      messages: req.messages,
      output_config: {
        effort: req.effort,
        ...(req.jsonSchema ? { format: { type: "json_schema", schema: req.jsonSchema } } : {}),
      },
    });
    if (res.stop_reason === "refusal") {
      const d = res.stop_details;
      throw new ModelUnavailable(`The model declined (${d?.category ?? "no category"}).`);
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
