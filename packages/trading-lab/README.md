# @rowjow/trading-lab

Trading Lab's learning loop (DECISIONS/0004). Pure logic, no database and no trading.

1. **Read** closed trades from joe's journal app through a read-only `trades-feed` edge function (`readTradesFeed`). It uses `TRADES_FEED_URL` and `TRADES_FEED_TOKEN` from the Town's `.env`. The token is sent as the `x-feed-token` header, and only trades changed since the last read are fetched.
2. **Score** each setup (indicator combination × asset): win rate and expectancy (in R when available, otherwise PnL), overall and over the last 10 trades.
3. **Verdict:** under 20 trades means `testing` (small samples are mostly luck). Profitable overall and recently means `keep`. Profitable overall but losing lately means back to `testing`. Losing on average means `dump`.
4. **Loss memory:** exact conditions (asset, indicators, direction, timeframe, session) with at least 3 losses and a loss rate of 70% or more go on the `avoid` list. `checkSignal` blocks a signal that matches one, or one from a dumped setup.
5. **Playbook:** `buildPlaybook` returns keep, testing, dump and avoid. `diffPlaybooks` lists what changed, for the audit log.

joe chose fully automatic delivery (14 Dec 2026): the playbook goes to the bot without a per-change approval, and every change is written to the audit log. The bot trades in joe's app; the Town never places, changes or cancels an order. None of this guarantees wins: it stops repeated mistakes and favours what has actually worked.
