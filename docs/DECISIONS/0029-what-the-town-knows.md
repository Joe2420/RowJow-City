# 0029 What the Town knows: joe's notes and checked facts

Date: 25 Dec 2026. Status: merged 25 Dec 2026 (PR 55).

## Context

The master brief (section 13) wants a knowledge system that keeps the owner's preferences, established facts and untrusted content apart, with source, date and review status, and lets the owner inspect, correct and remove it. The Town had search, lessons per agent and instructions per agent. A wish that holds for everyone had to be written into each agent, and a finding stayed inside the report it came from.

## Decision

One table, `knowledge` (migration `0051_knowledge.sql`), with two kinds that never mix, and a Knowledge page in the console.

- **Notes** are joe's own words, for the whole Town, one department (and the ones below it) or one project. The gateway adds them to every model step of the work they hold for, reviews and Townhalls included. At most 40, because every call pays for them.
- **Facts** come from the Auditor: when it accepts a research report, the same model call names up to 3 findings it saw in the pages. The Town keeps one only if the report cited that page, the page holds every number in it, and it is a plain statement without links, markup or orders.
- **Facts are data.** They go to the steps that decide what to do next (planning research, Townhall proposals), marked as such. A report is never written from them, for the reason in 0019: a mistake would then look proven.
- **They age.** After 90 days a fact is no longer given until joe says it still holds. A newer check of the same thing replaces it. If joe sends back or rejects an accepted report, its facts go.
- **joe's word wins.** What he corrected or removed isn't brought back by a new report.

Neither kind changes what an agent may do: the policy engine doesn't read them.

## Limits

- The number check doesn't prove the sentence is right; the Auditor's reading does that, and it can be wrong. Each fact shows its page.
- "The same thing" and "on this subject" compare words, so other wording is missed.
- Facts only start to appear once paid agents run again in January.
