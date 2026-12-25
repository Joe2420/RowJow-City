# 0024 A strategy library that approves and rejects by itself, and joe's own indicators in the backtests

Date: 24 Dec 2026. Status: merged (PR 43, 24 Dec 2026); follow-up below.

## Context

After the trading screen (0023), joe asked for two things:

- "make the agent also include the indicators and see if they are worth including";
- "make the agent choose new strategies, he either finds online or by himself tests them and approves when good reject when not, so we can continuously use what is working and remove what is not".

He also asked where the agent's coins and strategies come from. Coins come from the Trading Lab's kept and testing setups (most traded first). Until now the strategies were three fixed textbook rules.

## Decision

**A strategy is a recipe, never code.** A recipe is one entry block (EMA cross, MACD cross, RSI reversal, range breakout, Bollinger reversal or breakout, Supertrend flip, stochastic cross), an optional filter (trend, trend strength, quiet market, session) and an exit (ATR stop, target in R, time limit). Recipes are data in `strategy_library`, so nothing found anywhere is downloaded or run.

**Where new strategies come from.** Each pass adds 6 candidates:
- classic strategies from trading literature, written once as recipes (Turtle breakout, Connors RSI-2, MACD with the 200 average, Bollinger mean reversion and squeeze, Supertrend 10/3, EMA 9/21 with ADX, stochastic pullback, London/NY breakout);
- variations of the approved and still-testing recipes (one setting, the filter or the exit changed);
- new combinations the agent invents (seeded, so a pass can be replayed).
A key per recipe means it never tries the same recipe twice. "Finding strategies online" with a model waits for January's budget; a model can then propose recipes in the same format.

**How it approves and rejects.** A recipe runs with fixed settings (nothing tuned) on the Lab's markets: learned = first 70% of 4,000 candles, unseen = last 30%.
- Approved: at least 30 learning and 20 unseen trades, profitable on both parts, unseen profit factor at least 1.15, profitable on at least half the markets, and then profitable again on two hold-out coins (BTC, ETH, SOL, ... that the selection didn't use).
- Rejected: lost on either part with enough trades, or still undecided after 3 passes.
- Retired: an approved recipe that stops working on fresh candles or on the hold-out coins.
Every decision is a row in the append-only `strategy_checks` log with the evidence, so the history stays visible.

**joe's indicators.** The journal app sends each indicator's rules with every bot trade (`indicator.rules`: conditions such as sweep, SFP, FVG tap, break of structure, higher-timeframe trend, session, RSI divergence and open-interest change; a fib limit entry; a stop below the swing; an R or liquidity target; a fib trail; partials). The Lab now keeps them (`trading_lab_indicators`), and the agent replays each indicator on the coins its bots traded most, at its own candle length. Open interest comes from Bybit's public open-interest endpoint.

The feed has the rule names and settings but not the app's code, so the replay is the Town's reading. It is therefore compared with the bots' real entries first (same side, within 6 candles). When the copy finds fewer than 40% of at least 5 real entries, the verdict is held back. Otherwise an indicator is "worth including" or "not worth it" by the same evidence rules as a recipe, judged on its own coins.

**What approved means.** Approved means approved for simulation and the trading screen. Nothing is sent to joe's bot app (the Lab's playbook push is unchanged), and real-money trading stays parked.

**The "promising" verdict is stricter.** A standard strategy that lost on the learning part is now "mixed", not promising, even when it won on the unseen part.

**On screen.** The trading screen has a "Strategy library" tab with joe's indicators (worth including, not worth it or undecided, plus how many real entries the copy found), the approved strategies, the ones still testing, and the rejected and retired ones with their reasons. The backtest terminal groups each market's strategies into your indicators, the library and the standard ones. The village board's Backtesting house shows the library counts.

## Limits

- The indicator copy is an interpretation. Exact session hours, the fib trail anchor and the swing definitions may differ from the app. The match rate shows how close it is.
- `cme_gap`, `gex_positive` and the news filter can't be tested. Optional ones are skipped; a required one is listed as "could not test".
- 4,000 candles is about 14 days on 5-minute candles. Results are simulated and need more passes before they mean much.
- A pass stores one batch per market. Only the top 4 runs per market (and joe's indicators) keep their equity curve and chart lines; the screen rebuilds the rest from the trades. Expect a few MB per pass; a clean-up of old batches can come later.
- Migration 0049 adds `strategy_library`, `strategy_checks` (both append-only) and `trading_lab_indicators`, and allows the "mixed" verdict.

## After the first real pass (24 Dec 2026, joe's PC)

Nothing was approved. All 6 new recipes and every replayed indicator lost on at least one part. Some copies really follow the bots: "15min BTC Rowjow2 · v2 rejected" found 9 of 10 real entries (luck alone would give under 1). Others matched no better than luck. Changes:
- Bybit's rate limit dropped 2 markets. Market data now retries up to 3 times (1, 2 and 4 seconds) on HTTP 403/429 and retCode 10006/10018.
- 4 coins per indicator instead of 2, because the busiest indicators trade dozens of coins.
- Each coin is tested on the candle length its bots actually used there (some "5min" indicators run on 30-minute charts), not only the rules' timeframe.
- No verdict at all for an indicator with fewer than 5 real entries to compare (before, it could still be rejected).
- The library shows what the bots really made on the same coins, in R, next to the copy's result.

## After the second real pass (25 Dec 2026)

With PR 44 no market failed (39 markets, about 3 minutes). Still nothing approved: 6 of joe's indicator versions rejected, 8 without a verdict; of 6 new recipes 5 rejected, and Supertrend 10/3 (good on the selection coins) lost on the hold-out coins. One rejection looked unfair: "30min ROWJOW 62% · v4 rejected" found 17 of 30 real entries, but the copy took 443 trades where the bots took 30, and the bots made +24.6R on those coins.

The first guess (the bots skip low setup scores) was wrong: joe's app says the score only sizes trades (0.5 to 1x), it never skips one. The bigger part of the gap is time: the copy covers about 83 days of candles, while these bots traded for 13 days (12 to 25 Dec). Per day the copy trades about 2 to 3 times as often as the bots.

Changes:
- The match also counts the copy's trades, and their R, over the same days as the real entries, and every indicator reason now sets the copy's result over those days beside the bots' own.
- When the copy still trades more than 3 times as often as the bots over the same days, the verdict is held back, like a low match.
- The library shows that ratio next to the match.

## Trades feed v2 (25 Dec 2026)

joe's app rebuilt the feed: rules sit once per indicator in a top-level `indicators` list (required setup conditions, required and optional filters, setup-score rule, bot settings), and trades point to their indicator by id. The reader turns each v2 indicator into the rules shape the Town already stores. The bots' limit order life (`limit_bars`) comes along as `orderBars`, and the replay lets its limit orders wait that long instead of the whole setup window. Rows marked not placed, error, submitting or cancelled are skipped. Manual trades carry journal notes instead of an indicator name, and the notes that are ticked become their labels. A full reload only adds or updates trades: the Lab keeps every stored trade, including ones the feed no longer sends.
