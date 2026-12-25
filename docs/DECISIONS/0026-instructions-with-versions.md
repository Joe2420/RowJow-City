# 0026 Instructions per agent, with versions

Date: 25 Dec 2026. Status: merged (PR 51).

## Context

The master brief asks for versioned agents. The table for it (`agent_versions`) was there since the first migration, but nothing used it: changing how an agent works meant a code change, and nobody could tell whether a change helped.

## Decision

- **joe writes, the gateway delivers.** Each agent's window has an Instructions tab. The gateway adds the text to every step of that agent, after the built-in instructions and before its lessons. The agent can't skip or change it.
- **Every text is a version.** Versions are never rewritten; the Town's database role can't update them. Saving a text the agent had before uses that version again. joe can go back to any version, or to none.
- **Results per version come from the records.** A task counts for the version its first report was written with. The tab shows reviewed tasks, how many ever came back (from the Auditor or joe) and the agent's model cost per task.
- **The bell speaks up, joe decides.** After 5 reviewed tasks on both sides, if the share sent back is at least 20 points higher than with another version, the bell says so. The Town doesn't switch by itself: these are joe's words.
- **The Auditor sees what the author was told,** so it doesn't send work back for following joe's wishes.

## Safety

Instructions change how work is done, not what an agent may do. The policy engine, gates and budgets don't read them. Only the owner can write them; every switch is in the audit log and each model call logs the version it used.

## Limits

- Five tasks is a small sample, tasks differ in difficulty, and lessons change meanwhile. It is a hint, not proof.
- Trying a new text on fixed example tasks before it goes live (Promptfoo) needs paid calls and is not built.
- The paper desk picks trades by fixed rules, without a model, so its tab says there is nothing to instruct.
