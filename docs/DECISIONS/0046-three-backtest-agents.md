# 0046 Three backtest agents: a strategy hunter, an indicator tester and a critic

Date: 30 Dec 2026. Status: proposed (PR for "Three backtest agents").

## Context

On the trading floor joe saw one backtest agent and asked: "also only one backtester working?", then "make two more of them then", and "can my pc not make them all work in parallel?". The coordinator's reading, which joe did not change: one critic that tries to break what the others like, and a second tester sharing the work (joe's ROWJOW indicators on one side, finding and testing new strategies on the other), each with a desk on the trading floor doing its own real work, running at the same time.

joe's new PC (i7-14700KF, 32 GB) also runs the Engineer's code checks, the local model and the video studio. The thread that lets those run side by side (PR 93) asked to keep the backtests to a few cores; memory is the tighter limit during a video.

## Decision

**Three agents, one pass.** The single backtest agent's work is split:
- **Strategy hunter**: the three standard strategies, the strategy library (approved, testing and 6 new candidates per pass) and the hold-out confirmation (0024).
- **Indicator tester**: joe's own indicators, replayed on the coins and candle lengths his bots trade, with the copy-vs-bots match (0024).
- **Critic**: takes every approval from the other two as it comes in and tries to break it with four tests:
  1. double costs (twice the fees and slippage on the same trades);
  2. luck (the result without its best 10% of trades, at least 3; and 1,000 reshuffles of its own trades, 90% must end in profit);
  3. older candles (the same rules on the 4,000 candles before the tested window);
  4. one candle late (every entry one candle later; only for recipes, since joe's indicators enter with limit orders).
  Two failed tests break it: a new approval becomes rejected, an earlier one retired. One failed test is a warning and changes nothing. An indicator the critic broke is not approved again for 7 days.

**In parallel, light on the PC.** The hunter and the tester run side by side, and the critic works through the approvals while they go on. They run in one Node process (the simulation is plain arithmetic: a pass measured about 1 s of processor time on the demo), pausing between markets so none blocks the others, so the crew uses at most about one core. Candles are shared: each market is downloaded once for all three, and at most 2 downloads run at once, so Bybit's rate limit holds. Worker threads were left out: they would only help if a pass took minutes of processor time, and they would cost memory, which is the tight limit during a video.

**One pass at a time.** The timer and "Run the three agents now" share one guard, so two passes never overlap.

**Recorded per agent.** Migration 0059 adds `agent` to `strategy_checks` and `backtest_batches` ('backtester' for older rows). The critic writes its own check after the approving one, so its word is the latest in the library, and an audit event `backtest.critic_review` per review. `backtest.library_pass` now names its agent.

**Trading floor.** Three desks instead of one, each with what that agent is doing right now while a pass runs (for example "Trying to break Turtle breakout: older candles, double costs, luck, one candle late"), its job and last result in between, and its own lines on the news wall.

Nothing else changes: no model calls, no broker, no orders, and approved still means approved for simulation only.

## Consequences

- Each agent stores its own batch per market, so a market both testers use is stored twice (same candles, downloaded once).
- The critic will usually reject more than before. That is the point: fewer approvals that only worked by luck or on one stretch of time.
- If a pass ever takes minutes of processor time (much bigger library), the work can move to worker threads without changing what is stored.
