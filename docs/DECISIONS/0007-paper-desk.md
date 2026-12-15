# 0007: Trading OS paper desk

Date: 14 Dec 2026. Status: built (Phase 7, third department). joe chose "Paper trading desk" as the first Trading OS work.

## Decision

Trading OS gets a Desk Lead and a Paper Trader. The Paper Trader tests the Trading Lab's setups with paper trades on live public prices, so we learn whether the setups hold up before the bot relies on them.

- **What it trades.** It only trades setups from the Lab's latest playbook that are on one coin: ones marked "keep", or still testing but not losing. A setup the Lab dumped, or a coin and side the Lab's loss memory remembers, is refused.
- **Prices.** It uses Bybit's public market data (`/v5/market/kline`, linear USDT and USDC pairs). That needs no account and no key, and the Town calls only that endpoint. The entry is the latest one-minute close when the Town opens the trade.
- **Rules the Town enforces** (`apps/api/src/paper/engine.ts`). These checks are done by the Town, not by the model:
  - The stop and target must be on the right sides of the entry.
  - The stop must be 0.2% to 10% away, and reward to risk must be 1 to 5.
  - At most one open trade per coin, 5 open in total, and 3 per task.
- **Closing.** Every minute the API checks the five-minute candles. A trade closes at its stop or target, or at the close after 48 hours. If one candle touches both the stop and the target, the stop wins, so paper results are not flattered. The owner can also close a trade at the live price. While the emergency stop is on the desk pauses, and afterwards it catches up from the candle history.
- **Results.** Each trade risks a notional 100 dollars (1R). Results are paper. They never go to the ledger as income, in line with the income plan ("demo is paper, not income").
- **Playbook forward test.** For every trade the bot took after the Lab's first playbook, the desk checks whether the playbook in force at that moment would have allowed it. It then compares "every trade" with "only the allowed ones". This uses only trades that already happened, so it costs nothing.
- **Review.** The Auditor checks each hand-in. It confirms the reasons match the setup's record and the candles, and that the note is clearly paper.

## Saving credits and watching live (joe, 15 Dec 2026)

- The Paper Trader sets the stop and target once and then waits. Watching costs nothing: the Town checks prices without the model.
- While trades are open, a desk task that the owner did not ask for makes no model call. The Auditor also makes no call when nothing new was opened.
- When a trade closes at its stop, target or time limit, the Town asks the desk to look again. Only one desk task waits at a time.
- The Trading OS panel shows each open paper trade on a live five-minute chart, with the entry, stop and target drawn in. The chart refreshes every 15 seconds.

## Safety

- There is no broker, no exchange key and no order endpoint anywhere in this path. `trade.place`, `funds.transfer` and `broker.settings.change` stay blocked by G6 for everyone, the owner included. No agent holds them, and a test checks that.
- The Paper Trader holds `paper.trade` (low risk, department scope), `model.invoke`, `task.update` and `doc.draft`. It holds nothing else.
- Positions and closes are append-only (`0015_paper_desk.sql`). Every open, refusal and close is in the audit log.
- `PAPER=off` turns the desk off completely.

## Not done (later)

- The Paper Trader cannot compute the bot's own indicator signals; those live in the journal app. It uses the setup's record and the chart.
- A Trading Coach for discipline reviews was the other option. It stays open for later.
