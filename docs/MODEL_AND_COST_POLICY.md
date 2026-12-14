# Model and cost policy

- Model calls are billed through an Anthropic API key (RD-003), never a personal plan sign-in.
- Monthly model spending cap: **USD 15**, hard stop (joe, 13 Dec 2026). It stays in USD, the currency Anthropic bills in, while all other budgets are EUR (joe, 14 Dec 2026). Seeded as the `provider:anthropic` monthly budget. Also set the same limit in the Anthropic Console as a second line of defence.
- All other budgets are in EUR.
- Every paid action (`model.invoke`, `spend.commit`) is checked against every hard budget on its chain (agent, project, department, provider, global); the tightest wins.
- Cost rows are labelled `actual`, `committed`, `estimate` or `forecast`. `actual` rows must cite a source. Reports never mix them.
- Revisit the cap once Phase 5 shows real costs.
