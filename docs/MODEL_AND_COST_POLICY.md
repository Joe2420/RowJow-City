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
- Simple, structured steps run on a cheaper model, `claude-haiku-5-5` (set by `AGENT_MODEL_LIGHT`; empty = always the main model), at USD 0.10 per million input tokens and USD 0.50 per million output, about a fortieth of the main model. Today those steps are the research plan (`plan`) and picking sources (`pick sources`), listed in `LIGHT_PURPOSES` in `apps/api/src/routes/gateway.ts`. The Town picks the model from the step; an agent cannot ask for one. Writing, code, reviews and Townhall proposals stay on the main model. Haiku has no server-side fallback, so if it declines a step, the Town does the same step again on the main model; both calls are booked, and the audit event names the declined model (`declinedOn`).
- Before a call, the worst case (input length plus the maximum output) is held as `committed` on the budget, so two calls running at once cannot both slip under the cap. After the call, the hold is released and the real cost from the token counts is booked as `spent_actual`, with a matching `actual` row in `cost_entries`.
- Monthly budgets reset on the first of the month (`budgets.period_start`).
- After topping up credits, the owner can start the model cap again mid-month: console, "Spending this month", **I topped up my credits** (`POST /api/costs/reset`, owner only, audited as `budget.reset`). It allows up to one more full cap that month. Cost records are kept, holds for running calls stay, and the Townhall's budget pace spreads the fresh cap over the days left. The limit set in the Anthropic Console is separate: if it is also USD 15 a month, raise it there too.
- EUR budgets are compared with USD costs at `USD_PER_EUR` (default 1.1).
- Every task also has its own allowance: `TASK_MAX_CALLS` (default 40) model calls, searches and page reads, and `TASK_MAX_USD` (default USD 2) of model spend, counted since the owner last moved the task. Past either, the gateway refuses the call (`task_limit_reached`), the worker parks the task as blocked with the reason, and the owner sends it back to "ready" to give it a fresh allowance. The auditor's reviews are never refused, so a report already written still gets its verdict.
- When the auditor sends a research report back, the next round revises it from the pages already read (one write call) instead of planning, searching and reading again. After 3 reports sent back, the task is parked for the owner instead of going round again. Model or network hiccups are retried at most 3 times per task before it is parked.
- A typical research task uses 4 to 6 model calls and about 15 gateway calls in its first round, and 1 to 3 model calls for each revision.
- `pnpm eval:research` calls Anthropic directly, outside the Town budget. It costs well under USD 1 per run; the Anthropic Console limit still applies.
