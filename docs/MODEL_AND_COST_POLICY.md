# Model and cost policy

- Model calls are billed through an Anthropic API key (RD-003), never a personal plan sign-in.
- Monthly model spending cap: **USD 15**, hard stop (joe, 13 Dec 2026). It stays in USD, the currency Anthropic bills in, while all other budgets are EUR (joe, 14 Dec 2026). Seeded as the `provider:anthropic` monthly budget. Also set the same limit in the Anthropic Console as a second line of defence.
- All other budgets are in EUR.
- Every paid action (`model.invoke`, `spend.commit`) is checked against every hard budget on its chain (agent, project, department, provider, global); the tightest wins.
- Cost rows are labelled `actual`, `committed`, `estimate` or `forecast`. `actual` rows must cite a source. Reports never mix them.
- Revisit the cap once Phase 5 shows real costs.

## How model calls work (Phase 5)

- Agents never hold the API key. They ask the Town API (`POST /agent/model`), which checks policy, the emergency stop and every budget, then calls Anthropic.
- Model: `claude-opus-5-5` (set by `AGENT_MODEL`), at USD 4 per million input tokens and USD 20 per million output tokens. Refusals by Anthropic's safety filters fall back to another model on Anthropic's side (`fallbacks: "default"`), billed at that model's price.
- Before a call, the worst case (input length plus the maximum output) is held as `committed` on the budget, so two calls running at once cannot both slip under the cap. After the call, the hold is released and the real cost from the token counts is booked as `spent_actual`, with a matching `actual` row in `cost_entries`.
- Monthly budgets reset on the first of the month (`budgets.period_start`).
- EUR budgets are compared with USD costs at `USD_PER_EUR` (default 1.1).
- A typical research task uses 7 to 10 model calls. Effort is "low" for planning and picking sources and "medium" for writing and review.
- `pnpm eval:research` calls Anthropic directly, outside the Town budget. It costs well under USD 1 per run; the Anthropic Console limit still applies.
