# 0023 A trading screen for the backtest agent, and a village that works together

Date: 24 Dec 2026. Status: merged (PR 40, 24 Dec 2026).

## Context

joe asked to "make the backtest agent use an interface where I can see what he trades, what position he is in etc, very high quality and professional", and to improve the Trading village both in how its houses work and in how they look and show information. Until now the Backtesting house had no work of its own, and the village's houses did not hand anything to each other.

## Decision

**The backtest agent is code, not a model.** It replays public Bybit candles (the paper desk's read-only source) through three standard strategies: EMA trend, RSI pullback and range breakout. It costs no credits, so it works while the Town's model budget waits for January. It runs every `BACKTEST_EVERY_HOURS` (12 by default, 0 = off) and when joe presses "Run the agent now". A pass is a few thousand candles of arithmetic, under a second.

**It tests what the bots trade.** It asks the Trading Lab which coins and candle lengths are behind the kept and still-testing setups (5, 15 and 30 min are read from the indicator name), most-traded first, at most 4 markets per pass.

**Honest numbers.** A signal is read on a candle's close and filled at the next open. Fees (0.055%) and slippage (0.02%) are paid on every fill. When one candle touches both the stop and the target, the stop counts. Parameters are picked on the first 70% of the candles only and judged on the last 30%. The verdicts are promising, overfit (good on the learning part only), losing, or too few trades.

**The trading screen** is a new "Trading" tab. It has a watchlist of tested markets, a candle chart with the strategy's lines, every fill and the unseen part shaded, and an equity curve. A replay with play, pause, step and speed control shows the agent's position at each candle: side, size, entry, stop, target, running result, worst and best. It also has the account, a trade list, an order log, how the parameters were picked, and learned vs unseen results. The chart is TradingView's Lightweight Charts, already in use (Apache-2.0).

**The village works as one.** A village board (`GET /api/trading/village`) gives each house a status, a headline and what it hands to the next. Journal → Lab: trades. Lab → Backtesting: the markets to test. Backtesting → Market Intel: candles, read as trend or range. Backtesting → Lab: whether a simple rule beats the bots on the same coin. Lab → Discipline Desk: the losing patterns to block. Lab → Academy: the version comparisons. Lab → paper desk: the setups to test live.

**The 3D village shows it.** Each house has a status light (green and breathing while it works, amber when it needs a look). Its tag shows what it is doing now. Glowing paths with moving light pulses run from each house to the one it feeds. A department's panel shows the same live lines and opens the trading screen.

## Limits

- The three strategies are standard rules, not joe's ROWJOW indicators. Their rules are in the trades feed (`indicator.rules`), but their format has not been checked yet. Testing them is the natural next step.
- Results are simulated. Nothing reaches a broker, and real-money trading stays parked (joe, 23 Dec).
- The cloud can't reach Bybit, so screenshots in the PR use a stand-in price server. Real numbers come from joe's PC.
- Migration 0048 adds two append-only tables (`backtest_batches`, `backtest_runs`). A batch stores its candles once, about 100 KB per market.

## Live desk (30 Dec 2026)

joe asked for one screen that shows what each agent is doing next to the trade log. The Trading screen now opens on a "Live desk" tab with three columns: the village's agents (the Trading Lab, the backtest agent and the paper desk, which run on timers, plus any hired agents in Trading OS and its houses with the task they are on), one trade log (your bots' trades from the Lab and the paper desk's simulated ones, newest first), and an activity feed written from the audit log. It is read only (GET /api/trading/desk) and adds no tables.

## Trading floor (30 Dec 2026)

joe liked a walk-in trading office (an Instagram post, layout only) and asked for it "to make it a little more interactive". The Trading screen now opens on a "Trading floor" tab: a pixel room where each village agent sits at a desk with a speech bubble saying what it is doing (from the live desk), screens that glow while it works, a price ticker from the backtest agent's latest candles, a "Trade of the Day" whiteboard (the Lab's best setup that made money over at least 10 of joe's bots' trades, with entry at the last close, stop 1.5 ATR, target 2R: an idea to look at, never an order), the paper account total and a news wall (big moves in the watched markets plus the village's big moments). You walk with the arrow keys or WASD or by clicking, and press E or click to look at a desk, the whiteboard or the news wall. Read only: GET /api/trading/floor, no tables.
