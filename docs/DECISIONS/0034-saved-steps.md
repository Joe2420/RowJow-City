# 0034 Agents go on where they stopped

Date: 26 Dec 2026. Status: accepted, merged 26 Dec 2026 (PR 63).

## Context

A task takes several paid model calls. When it was cut off (the PC went off, the Town was stopped for a game, a provider error, a parked task sent back), the next run started from the beginning and paid for the same plan, draft, code or script again. This gets more common: with the daily budget share (0031) tasks often wait overnight, and Settings can now stop the Town (0032). joe, 25 Dec: the budget should get work done.

## Decision

- The Researcher, Engineer and Producer save where they are after each step: pages read, draft, plan, code written, failed check, script. One row per task (`task_saved_steps`, migration 0054).
- A new run by the same agent goes on from there. It starts over when the question changed: another title, purpose, comment, file or review notes. Saved steps also expire after 30 days.
- The Engineer's saved step counts only while its workspace is exactly as it left it.
- The Producer drops a script when the render failed for a reason other than Docker, so a bad script is not rendered forever.
- The saved step goes when the work is handed in, or the task is finished or cancelled.
- It is only a help: if it can't be saved or read, the work goes on as before.

## Not chosen

- **Reusing model answers for identical requests in the gateway.** Searches, page texts and test output differ a little each time, so the requests rarely match.
- **LangGraph's own checkpoints.** Only the Researcher uses LangGraph, and the worker has no database access on purpose.

## Limits

- A model call that is running when the Town is stopped is lost and may be charged.
- Reviews, Townhalls, finance reports and paper trades use one model call per step, so there is nothing to save in between.
- Tasks that were parked before this change have no saved step.
