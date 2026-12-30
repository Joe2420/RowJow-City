# 0045 Free work runs side by side

Date: 30 Dec 2026. Status: proposed.

## Context

joe, 30 Dec: "parallel work it is for local agents so we max time spent". The Town's own agents already work at the same time, each in its own loop. Four places still made free work wait in line. On the PC (28 threads, 32 GB, 6 GB graphics card) the processor was 12 % busy while a video rendered.

## Decision

- **Every agent hired in the console gets its own loop.** They used to share one and work one after the other. A new one starts within seconds, without a restart.
- **The Engineer's checks run at the same time**, three at once for the whole Town. Each gets at most a quarter of the processor and 2 GB, so a quarter stays free. The Engineer now sees every failed check in one go, where it used to stop at the first.
- **Research reads its pages at the same time.** Its searches stay one after another: search engines block quick bursts.
- **The local model works on the processor while a video has the graphics card**, when `LOCAL_PROCESSOR_FREE_GB` (9) of memory is free. Otherwise it waits, as before.
- The worker no longer gives up on the Town after 5 minutes without an answer.

## What still takes turns, and why

- The graphics card: pictures, video clips and the local model don't fit on 6 GB together. qwen3:8b alone gets 27 of its 37 layers on the card, so a second copy there would only make both slower.
- Answers of the local model: one at a time, for the same reason.
- Paid Claude work: the budget's daily share, the task limits and one second try at a time stay as they are.

## Consequences

A code task whose first check fails now also runs its other checks. That is free, but its fix may read a longer list of failures. No migration.
