# 0043 Redos that fit the task's limit

Date: 29 Dec 2026. Status: accepted, merged 29 Dec 2026 (PR 86).

## Context

Each task may spend USD 0.75 on joe's PC. Code that the Auditor sends back is redone on the stronger model, at twice the price. On 29 Dec one such redo cost USD 0.72, so nothing was left to answer the Auditor's next note. Another task paid USD 0.14 for a new plan and reached its limit before any code was written. The Town would then have cancelled the first task, although its code passed the checks.

## Decision

- **The stronger model only when a whole redo on it fits** in what the task has left (about USD 0.90 with 20,000 answer tokens). Otherwise the redo runs on the main model.
- **No redo starts that can't be finished.** When what is left doesn't pay for a plan and the code on the main model (about USD 0.45), the task stops before it pays for the plan. It goes on with a fresh limit at its second try.
- **Handed-in work isn't thrown away.** A task that ran out after a hand-in gets its second try, like one with a saved step. It is still one second try and at most three send-backs.

## Consequences

With a limit of USD 0.75, code redos run on Opus. Raising `TASK_MAX_USD` brings the stronger model back by itself. The estimate is a guess from the length of the question, so a long answer can still end a little past the limit. No migration.
