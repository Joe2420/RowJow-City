# 0009: The Townhall looks back and ahead

Date: 16 Dec 2026. Status: proposed (joe chose to build the Townhall, Trading Lab and video tracks in parallel; this is the Townhall part).

## Why

joe, 16 Dec 2026: "The townhall needs to think ahead of what worked, what can be improved, make the necessary agents work on it and self improve." Master prompt section 6 asks for project reviews against expected and actual value, with traceable follow-up. Until now the Townhall looked only at what happened since the last meeting, never checked whether its own decisions worked, and gave idle departments a generic "find one useful step" task.

## Decision

Everything below is built from records only. It makes no model calls, so it works this month while the model budget is spent.

- **Scorecard per department, stored with every Townhall** (`townhall_scorecards`, append-only): results finished, results sent back (by the Auditor or by joe), results rejected, tasks blocked now, model spend, and cost per finished result. Counted from the audit log's task transitions and the cost records.
- **"What worked, what didn't" opens every agenda**: each scorecard against the last Townhall's (▲ better, ▼ worse), then a check of every decision approved earlier.
- **Decisions get checked.** The Chief of Staff names the number each proposal should move (`townhall_proposals.measure`). The next Townhall records one of these outcomes in `townhall_decision_checks` (append-only): *worked* (done and the number improved), *done*, *no change*, *failed* (rejected, cancelled or never created), *stuck* (open for more than 14 days) or *too early*. Final outcomes are not checked again. They also appear in the minutes.
- **The Chief of Staff and the Auditor use it.** The Chief is told to fix what didn't work, build on what did, name the number to move, and not repeat a stuck or failed decision unchanged. The Auditor checks that the number fits the work.
- **Targeted improvement tasks.** An idle department gets work aimed at its weakest number over the last 14 days. With a send-back rate of 25% or more, it gets "fewer results sent back", with the Auditor's latest notes attached. Otherwise it is "learn from rejected work", then "same quality for less" (over USD 0.50 per result), then "build on" the last finished result or "deliver a first finished result". The number is stored in the task's inputs.
- **A weekly look-ahead meeting.** The autopilot calls a Townhall when approved work is waiting, as before, and now also when 7 days have passed since the last one and work has moved since. It stays within the budget pace.

## Not in this step

Versioned agent prompts, tested with Promptfoo before use and with rollback (master prompt section 4, "Improve"). That needs real model calls to evaluate, so it comes with the January test.
