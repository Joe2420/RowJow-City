# 0010: The Trading Lab checks, tries filters and judges readiness by itself

Date: 16 Dec 2026. Status: proposed.

## Why

joe, 16 Dec 2026: "The trading bot needs to constantly check, try out filters and improve." joe chose a **tiny real account for a bot that has proven itself** as the Town's first money route. Master prompt 3.4: never call a strategy profitable from a small sample or from in-sample results; require out-of-sample and paper evidence first. Until now the Lab ran only by hand and judged setups on the same trades it learned from.

## Decision

All of this is plain TypeScript in `packages/trading-lab/src/research.ts`. It makes no model calls and places no orders.

- **Runs by itself**: the API runs the Lab every `LAB_EVERY_MINUTES` (default 60) when the trades feed is set up. When there are no new or changed trades, it stores nothing and the last playbook stands.
- **Out-of-sample check**: per bot (indicator version), across all coins and per coin. It learns on the oldest 70% of trades and checks on the newest 30%. "Holds" means it wins on both parts; with fewer than 8 unseen trades the answer is "too early".
- **Filter tester**: per indicator family, it tries longs only, shorts only, weekdays only, weekends only, and skipping each session (taken from the app, or from the hour the trade opened: Asia, London, New York, Late). A filter is picked on the learn part and called **helps** only if it also beats "no filter" on the unseen part. Otherwise it is **no help** (curve fitting) or **too early**. Trend versus choppy market needs candle data and comes later.
- **Ready for a tiny real account** (bot trades with R only):
  1. Backtest bars, judged only on the trades up to that moment: at least 40 trades, wins on the learn part, at least +0.05 R per trade on unseen trades, profit factor of at least 1.2, worst drawdown of at most 8 R, and at most 7 losses in a row.
  2. Then a forward test. The first 20 trades after it first passed must also win. Statuses: *ready*, *forward test*, *failed forward test*, or *not yet* (with what's missing).
- **One definition of the risk numbers** (`riskStats`): drawdown from a running high that starts at 0, losing runs counted by outcome "loss", and profit factor. The cost-cuts thread's DuckDB explorer uses the same definitions.
- **Plain-language changes** ("ROWJOW 30min AI v1 (all coins): ready for a tiny real account (was in its forward test)") go into the audit log, the server log and `pnpm lab run`.
- **To the bot (optional)**: when `PLAYBOOK_PUSH_URL` and `PLAYBOOK_PUSH_TOKEN` are set, each new playbook is POSTed to joe's app. It carries decisions only (keep, dump, avoid, dumped versions, filters that help, ready bots), never trades. joe chose automatic delivery on 14 Dec 2026. Every send is audited, with the result confirmed by the target's answer, and the token is never logged.
- Console: "Ready for a tiny real account?" and "Filters tried" in the bots' evidence panel.

## Safety

"Ready" is advice to joe. Switching a bot to real money happens only in joe's app, by joe. The Town still has no broker, no key and no order code. G6 stays blocked for everyone.
