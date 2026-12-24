import type { ModelRequest, ModelResult } from "./model.js";

/**
 * The free model on the owner's PC (Ollama), used for the first try of basic work
 * (joe, 24 Dec 2026: "for basic tasks a free local agent ... and only necessary API calls").
 * It costs nothing, so it also keeps working when the month's Claude budget is used up.
 * It shares the 6 GB graphics card with the video studio: while ComfyUI is rendering,
 * the local model is "busy" and the agent waits instead of slowing the render down.
 */
export interface LocalModel {
  readonly enabled: boolean;
  /** As the cost log names it, e.g. "ollama/qwen3:8b". */
  readonly model: string;
  /** True while the graphics card is busy with a video render. */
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

export function ollamaModel(baseUrl: string, model: string, opts: { comfyUrl?: string | undefined; fetchImpl?: typeof fetch; timeoutMs?: number; maxContext?: number } = {}): LocalModel {
  const f = opts.fetchImpl ?? fetch;
  return {
    enabled: true,
    model: `ollama/${model}`,
    async busy() {
      if (!opts.comfyUrl) return false;
      try {
        const q = (await (await f(new URL("/queue", opts.comfyUrl).toString(), { signal: AbortSignal.timeout(3000) })).json()) as { queue_running?: unknown[]; queue_pending?: unknown[] };
        return (q.queue_running?.length ?? 0) + (q.queue_pending?.length ?? 0) > 0;
      } catch {
        return false; // ComfyUI isn't running, so nothing is rendering
      }
    },
    async complete(req) {
      const chars = req.system.length + req.messages.reduce((n, m) => n + m.content.length, 0);
      let res: Response;
      try {
        res = await f(new URL("/api/chat", baseUrl).toString(), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model, stream: false, think: false, keep_alive: "2m",
            ...(req.jsonSchema ? { format: req.jsonSchema } : {}),
            options: { temperature: 0.3, num_ctx: contextFor(chars, req.maxTokens, opts.maxContext), num_predict: req.maxTokens },
            messages: [{ role: "system", content: req.system }, ...req.messages],
          }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 20 * 60_000),
        });
      } catch (e) {
        if ((e as Error).name === "TimeoutError") throw new LocalFailed("The local model took too long.");
        throw new LocalDown(`The local model is not reachable: ${(e as Error).message}`);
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
