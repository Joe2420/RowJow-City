# 0041 Work is not sent back for ever

Date: 29 Dec 2026. Status: merged (PR 84, 29 Dec 2026).

## Context

The Town got the last USD 4.67 of December to spend. The paper desk handed in a report, the Auditor sent it back, and the desk handed in the same text again, every 15 seconds at about USD 0.03 a review. Code writes the desk's note, so it can't act on notes. A task's own allowance (`TASK_MAX_CALLS`, `TASK_MAX_USD`) only refuses the agent doing the work, not the Auditor, so only the day's share would have stopped it.

## Decision

- **The same text twice ends the task.** When a sent-back task comes in with the same text and the Auditor would send it back again, it is rejected instead, with the Auditor's notes.
- **Three send-backs at most** (`SEND_BACKS`). When the fourth hand-in doesn't pass either, the task is rejected. Counting starts again after the owner's word or the Town's second try.
- **A paper desk hand-in is accepted or rejected, never sent back.** The Auditor judges it by the prices from when the trade opened, not today's.
- **A stopped department's hand-ins aren't offered for review.** The review was paid, but its verdict could not be saved, so it was asked and paid again a minute later.
- **Long answers are streamed** (`apps/api/src/gateway/model.ts`). Without half price, the Engineer's code answers go out directly, and Anthropic's SDK refuses a plain call that could take over ten minutes.

The rule sits in the one place where a task changes state (`apps/api/src/routes/tasks.ts`), so it covers every department. No migration.

## Consequences

A rejected task shows its reason, and joe can still have it done again.
