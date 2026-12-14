# 0007 Townhall autopilot

Date: 14 Dec 2026. Status: built on joe's request, in review.

joe: "make the townhall the place where agents go to after work is done for approval, only if really necessary i'll approve otherwise it should be answered by the townhall then continue the work, they should all be having something to do to improve or get more income".

## Decision

The Town runs the Townhall by itself (`apps/api/src/autopilot.ts`, once a minute from the API process, or `POST /api/townhall-autopilot/run`):

1. When approved work is waiting and no meeting is running, it calls a Townhall (`called_by = system:townhall-autopilot`). The Chief of Staff proposes and the Auditor reviews, as before.
2. When that meeting is open, the Townhall approves a proposal by itself only if **all** of these hold: it is "implement" work, it needs **no approval gate**, the **Auditor agreed**, the department has no kill switch, today's automatic-task limit has room, and model spending is on pace. The follow-up task goes straight to the department's agent.
3. Everything else waits for joe, with the reason: work behind any gate (G1 to G7), anything the Auditor disagreed with, and every "decide" item. The meeting closes; joe decides these later from "Waiting for you" in the Townhall panel, even after the meeting closed. Items that only waited for budget or the daily limit are approved later when there is room.
4. Approved work discussed at a closed Townhall is marked completed by the system.
5. A department with an active agent and no open work gets one "Improve <department>" task: find and do one useful step, or one that helps income. The task text forbids spending, publishing, posting, messaging and creating accounts.

## What never changes

- Gates are never passed by the autopilot. Gated follow-ups become proposed tasks, and starting one still files an approval for joe per gate.
- Trading and money movement (G6) stay blocked. Publishing (G2) stays with joe; a Media follow-up produces a draft only.
- The emergency stop halts the autopilot completely; so does switching it off in the console.
- Every automatic decision is an audit event (`townhall.decide` with `by: townhall`, `townhall.autopilot`), and the minutes say who decided each item.

## Budget pace

The USD 15 monthly model cap covers roughly 30 to 40 tasks. New automatic work starts only while this month's spend (actual plus held) is under the cap spread evenly over the month, plus USD 0.50. The daily limit defaults to 4 automatic tasks (0 to 20, set in the console).

## State machine

`system` may now move a task proposed to ready, ready to assigned, and approved to completed. Starting work (to in progress) still checks the gates, so a gated task cannot start without joe.
