# 0039 The Town at a glance

Date: 27 Dec 2026. Status: accepted, merged 27 Dec 2026 (PR 77).

## Context

The master prompt (section 14) asks for a Town overview: health, current activity, urgent approvals, a financial summary and key alerts. The bell shows what needs joe, but nothing showed the rest in one place. joe asked for it more than once: "show me where we at", and on 26 Dec "Is the town currntly working on anything because we cannot restart rn?".

## Decision

The console opens with **The Town now**, read from the Town's own records (`GET /api/town-now`, owner only). No model is asked and nothing is stored.

| Part | What it says |
| --- | --- |
| Can it restart now? | Better wait while a video is being made (a restart loses it) or while an agent waits for an answer that is already being paid for. Otherwise yes: tasks go on afterwards, and half-price answers are kept by the batch service |
| Running | The video, the Townhall, each task with its agent, reports with the Auditor, half-price answers on their way |
| Coming up | The next video, when paid work goes on, tasks ready to start, what the next Townhall waits for, proposals that are held back and why, the next repeating task |
| Week by week | Eight weeks of finished tasks, tasks sent back, model costs, videos posted and their views |
| Getting better? | The last four weeks against the four before: sent back per finished task, and model cost per finished task. "Too early" below five finished tasks in either |
| Money this month | Earned, spent and the result, from the ledger. Only real amounts, never demo trades |

A Townhall proposal that is held back because its department has stuck tasks starts by itself, so the console now lists it under "Next up" and not under "Waiting for you". The bell already treated it that way.

## Limits

- It only knows about the Town's own programs. A video practice run started by Windows, or another program on the PC, is not on it.
- The views are the newest numbers read for each video, so a recent week looks smaller than an old one.
