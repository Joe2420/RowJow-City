/**
 * Anthropic list prices in USD per million tokens, first-party API, checked
 * 14 Dec 2026. Used to turn each response's reported usage into a cost row.
 * The Anthropic Console invoice stays the authority; the monthly cap is also
 * set there as a second line of defence.
 */
export const PRICES_USD_PER_MTOK: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
};

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

/** Unknown models are priced at the most expensive known rate, never at zero. */
export function costUsd(model: string, u: Usage): number {
  if (model.startsWith("ollama/")) return 0; // the free model on the owner's PC
  const p = PRICES_USD_PER_MTOK[model] ?? { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 };
  return (
    (u.input_tokens * p.input + u.output_tokens * p.output + (u.cache_read_input_tokens ?? 0) * p.cacheRead + (u.cache_creation_input_tokens ?? 0) * p.cacheWrite) /
    1_000_000
  );
}

/** Worst case before the call: every input character a token, plus the full output allowance. */
export function upperBoundUsd(model: string, inputChars: number, maxTokens: number): number {
  return costUsd(model, { input_tokens: Math.ceil(inputChars / 3), output_tokens: maxTokens });
}
