# 0042 Two Engineers, and edits that work on Windows

Date: 29 Dec 2026. Status: accepted, merged 29 Dec 2026 (PR 85).

## Context

joe asked for one or two more Engineers, because other agents wait for the only one. The Chief of Staff prepares a Townhall once nobody has open work, so a queue of code tasks holds up new work for everybody.

The Engineer also failed for a reason that a second one would share. On joe's PC, Git writes files with Windows line ends (CRLF). An edit of several lines comes back with plain line ends, so it never matched. Edits of one line did, so half of a change went in and the check failed every time (USD 0.74 for one task).

## Decision

- **Two Engineers with the same rights** (`apps/api/src/setup-research.ts`). A third needs `ENGINEERS=3` in `.env` and `pnpm agents:setup`, with the Town stopped.
- **One task, one Engineer, one copy of the code.** Each task already had its own copy. New work goes to the one with the least open work. One without work takes over what the other hasn't started, or what the Auditor sent back (`apps/api/src/colleagues.ts`).
- **A paused agent's work doesn't look open**, so it doesn't hold up the next Townhall.
- **Edits match whatever the line ends are**, and new copies of the code get plain ones.
- **No money for nothing.** A fix that changes nothing ends the attempt with the reason, and no code is written when the plan named no existing file. Edits that don't match are in the log.

## Consequences

The budget stays the same, so two Engineers spend it faster. No migration.
