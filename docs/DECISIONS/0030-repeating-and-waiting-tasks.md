# 0030 Repeating tasks and tasks that wait for each other

Date: 25 Dec 2026. Status: merged 25 Dec 2026 (PR 56).

## Context

Every task ran once, and joe had to start the next one himself, also when it only made sense after another. The `dependencies` column has been on tasks since the first migration, but nothing used it.

## Decision

**Repeating tasks** (`task_repeats`, migration `0052_repeats.sql`, `repeats.ts`). joe gives a title, a department, a rhythm (day, week or month) and a first date. On its day the Town makes an ordinary task from it and gives it to the department's agent. Everything that holds for a task holds for it: limits, gates, review.

- It never piles up. Nothing new is made while the last run is open or blocked, and missed days become one run.
- It follows the month's budget pace, unlike a task joe starts by hand, because it spends money without anyone looking. The console says why a due one waits.
- A new run of a research task starts from the last run's report.
- Dates count from the first one, so the 31st becomes the last day of a short month and then the 31st again. Days are UTC.

**Tasks that wait** (`waits.ts`). A task that hasn't started can wait for up to 5 others. Assigned while it waits, it starts by itself once they are accepted, and its agent and the Auditor read their results, marked as information and not instructions. If a task it waits for is rejected or cancelled, it doesn't start; the bell tells joe. Circles are refused.

Both are joe's own orders, so they also run while the Townhall autopilot is off. The emergency stop and kill switches hold them. Only the owner can set them up; agents have no route to them.

## Limits

- The pace also holds back repeats that would cost nothing, such as a paper desk check.
- Sending an accepted task back doesn't stop work that already started from its result.
- At most 20 repeating tasks.
