# 0016 Agents learn from work that is sent back

Date: 22 Dec 2026. Status: merged (PR 30).

## Context

joe's goal is a Town whose departments learn and improve without his input. Until now the Auditor's notes helped one task: the agent read them while redoing it and then made the same mistake on the next one. The month's model budget is used up, so learning must not add model calls.

## Decision

**The Auditor writes the lesson in its usual review.** When it sends work back or rejects it, the same answer holds one short rule that would have prevented the main problem and applies to any future task. Checks done by code alone (citations, failed tests) give no lesson, and the paper desk gets none because it works by fixed rules.

**The gateway hands lessons out.** It adds the agent's lessons to the instructions of its writing steps (reports, code, scripts), not to planning on the light model or to reviews. Agents can't skip, change or add lessons.

**Results decide, not opinions.**

- One lesson per agent is tested at a time, once the agent has at least 3 reviewed tasks and one of its last 10 was sent back.
- After 5 reviewed tasks written with it, the share that was ever sent back or rejected (by the Auditor or by joe) is compared with the share over those earlier tasks.
- Lower: it stays. Equal or higher: it is dropped, and the same rule is not taken again.
- At most 5 lessons stay per agent. A sixth replaces the oldest.
- Rework of a report first written before the lesson doesn't count.

**joe can overrule.** The agent's window has a Lessons tab with each lesson, where it came from, its numbers and a switch.

## Safety

A lesson lasts, and it comes from a model that has read untrusted pages, so it could carry an injected instruction. Therefore:

- The Town refuses lessons with links or markup, longer than 240 characters, or that mention instructions, approvals, gates, budgets, permissions, audits or secrets.
- Lessons are given to the agent as advice that comes after the task and the rules.
- They change nothing about what an agent may do: the policy engine, gates, budgets and the independent review never read them.
- Every new, tested, kept, dropped or switched lesson is in the audit log, and each model call logs which lessons it used.

## Cost

No extra model calls. A review answer grows by a sentence, and a writing step by at most 6 short lines.

## Limits

Five tasks is a small sample, so luck will sometimes keep a useless lesson or drop a good one. It is meant to be cheap and to lean towards dropping. Tasks also differ in difficulty, which this does not correct for. joe's own notes on work he sends back count in the results but do not become lessons yet.
