# 0044 Blocked work holds up nothing else

Date: 29 Dec 2026. Status: accepted, merged 29 Dec 2026 (PR 87). Changes part of 0031 and 0038.

## Context

On 29 Dec the Town stood still with USD 2.15 left to use before 1 January. Two code tasks were blocked. The daily share of the budget was used up until the next morning, and a blocked task kept its whole department from getting other work.

## Decision

- **A blocked task holds up only the next step of its own project.** Its department still gets Townhall follow-ups, improvement work and ideas to test. Only a new improvement task waits while the last one is stuck.
- **A second try goes to whoever is free.** One Engineer at work no longer keeps the other from it.
- **In the last three days of a month, all that is left of its cap may be used** (`USE_IT_UP_DAYS`). It doesn't carry over to the next month. The cap itself stays.

## Consequences

The old rule kept failed work from eating the budget (20 Dec: half a day's spending). That is now up to the limit per task, one second try, three send-backs and four automatic tasks a day. No migration.
