# 0037 Each agent has its own memory

Date: 26 Dec 2026. Status: accepted, merged 26 Dec 2026 (PR 68).

## Context

joe wants each agent to have its own memory of what works and what doesn't, and to check it before the next task, so the Town keeps improving by itself (26 Dec). Agents already got rules from work the Auditor sent back (0016). Four things were missing: nothing was kept from work that went well, joe's own words were used for one redo and then lost, the Auditor and the Chief of Staff learned nothing, and an agent didn't look anything up when it started.

## Decision

**What goes in**, without an extra model call:

- *Worked:* when the Auditor accepts work, the same answer names the one thing worth repeating.
- *Went wrong:* joe's words when he sends work back or rejects it. The author keeps them, and so does the Auditor if it had accepted that work. What was kept from that work as "worked" goes.
- *Townhall:* for the Chief of Staff, proposals joe turned down with a reason, and whether approved ones moved the number they were for.

What joe wrote on sent-back work before this existed is copied in by the migration.

**Looking first.** When an agent starts a task (or the Auditor takes one up), the Town looks in that agent's memory and picks at most 5: the same subject first, then joe's latest words, then something not tried yet, then what has the best record. The agent can't skip this. It gets the same memories in planning, writing and redo steps. The look is in the activity log and on the task.

**Keeping what helps.** After 5 reviewed tasks with a memory from the Auditor, it is dropped if clearly more of them came back (30 points) than of the agent's tasks without it. joe's words are never dropped by the Town.

**joe's side.** A Memory tab for every agent, with where each memory came from, how often it was used and how that went, and Forget and Bring back. The tested rules of 0016 moved into it.

## Safety

- Text from the Auditor passes the same filter as lessons: no links, markup, or words about approvals, budgets, instructions or secrets.
- Memory is given at the end of the question, as background, and can't close its own frame.
- It changes nothing about what an agent may do. The policy engine never reads it.
- Adding, looking up, dropping, forgetting and bringing back are all in the audit log.

## Cost

No extra model calls. A review answer grows by a sentence, and each step by at most 5 short lines.

## Limits

- The Paper Trader works by fixed rules without a model, so its memory stays empty. It learns through the Trading Lab's results. The video rules in the Video Lab also stay where they are.
- "Same subject" is matched on words, so the same thing in other words can be missed.
- Five tasks is a small sample: luck will sometimes drop a good memory or keep a useless one.
- A rule under test (0016) is compared with earlier tasks. Memory changes those results too, so a rule may get credit that belongs to the memory.
