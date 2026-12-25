# 0028 Paper trades are checked by fixed rules, for free

Date: 25 Dec 2026. Status: merged 25 Dec 2026 (PR 53).

## Context

The paper desk picks its trades by a fixed rule in code since 20 Dec, and the Town checks each one again when it opens. The Auditor still asked Claude to check that the numbers follow the rule. So every hand-in with a trade waited as soon as the month's budget was gone, while hand-ins without trades were approved for free.

## Decision

The Auditor checks these hand-ins in code first (`apps/worker/src/paper-check.ts`):

- the setup was on the Lab's list when the trade opened, and the reason quotes that record;
- the hourly prices of that moment show the trend, the 24-hour average and the 24-hour low or high the reason names;
- the stop is just beyond that low or high, and the target is 2R;
- the note is word for word what the desk's rule writes, so it holds no added claims or advice.

If all of it is confirmed, the hand-in is approved without a model call. If anything is not, Claude reviews it as before, is told which points are open, and waits for the budget if there is none. The code never rejects work by itself.

The Town sends the Auditor the prices and the Lab's record as they were at the opening, so a later market or playbook does not count against a trade.

## Limits

- A trade whose old hourly prices can't be read goes to Claude.
- Change the desk's rule or its wording, and the check follows, because both use the same functions. Hand-ins written with older wording then go to Claude.
