# 0031 Paid model calls follow the day's share of the month's budget

Date: 25 Dec 2026. Status: proposed.

## Context

joe (25 Dec 2026): "I think adding new token will get drained really fast this time, can we somehow prevent that or find workarounds it needs to last longer than 1 week".

The month's pace (`budgetPace`, the cap spread evenly over the days plus USD 0.50) only held back new work that the autopilot and repeating tasks start. Paid calls themselves had only the monthly cap. In December the whole USD 15 went in a few hours several times: tasks joe approved started at once, Townhalls ran ahead of pace, and work under way went on until the cap. On 20 Dec, USD 14.83 went between 13:13 and 17:11 UTC.

## Decision

**The gateway applies the pace to every paid model call** (`DAILY_PACE=on`, the default). Before a paid call is held against the budget, the month's spending plus open holds is compared with what the month allows by now. If it is past that, the call is refused with `daily_pace_reached` and audited with the figures. With USD 15 that is about USD 0.48 a day, plus the USD 0.50 slack. After a mid-month top-up the new money is spread over the days left, as before.

- The new call's own worst case is not counted, so one big call (a long report or a code change) still fits early on the 1st. At most one call goes past the share.
- Free local calls (Ollama) never reach this check.
- Agents wait where they are (patient.ts), as for a used-up budget. The Auditor puts a waiting review aside and tries again in 15 minutes, not after the growing back-off that could reach a day.
- The worker says "today's share is spent", not that the budget is gone.
- `DAILY_PACE=off` keeps only the monthly cap.

**Finish first, then earn** (joe, 25 Dec 2026: "its not only about lasting but actually getting work done with the tokens and start making some money"). Money that stops half way buys nothing, so the share goes in this order (`paceRefusal`, `workKind`):

1. **Work under way:** a task that already has paid calls, a review of a hand-in, or a Townhall. It may go up to USD 0.75 past the share (`FINISH_SLACK_USD`) to reach its hand-in, instead of stalling half way.
2. **New work for a project joe approved and that is running** (the Town's way to earn, as the "Earn the Town's first real money" thread proposed). It starts as soon as the share allows. Video and Media tasks count here too: joe chose "only grow the channel" on 26 Dec 2026 (three new videos a week from 11 January), and their paid part is only the script and its review.
3. **Other new work** (idle improvements, Townhall follow-ups on the Town itself) starts only when the share has room for a whole small task (USD 0.50, `START_ROOM_USD`).

**The Engineer gets room to finish its answer.** Its code answer may now use up to 32,000 tokens (the gateway's limit was 16,000). The model's thinking counts towards the limit, and in December six code tasks were cut off half way and blocked after paying USD 0.43 to 0.48 each.

**This changes two choices from 20 Dec 2026.** Townhalls called ahead of pace, and tasks joe starts by hand, now also wait for the day's share before they make paid calls. They still start, but their paid steps go on as the month moves along.

## Consequences

The pile on the 1st takes a day or two instead of an hour (rehearsed in `january.test.ts` with the gateway's clock set to the 1st). A month can't be spent in its first week. joe can still top up, which spreads the new money over the rest of the month.
