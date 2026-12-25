# 0027 An agent's results, rights and own limit in the console

Date: 25 Dec 2026. Status: merged 25 Dec 2026 (PR 52).

## Context

The master brief wants an agent's profile to show its performance, activity and permissions, and wants budgets per agent. The Town already kept and enforced all of it, but joe could only see or change it through the API.

## Decision

- **Results tab.** Tasks finished, reviewed tasks sent back, model cost, per week and over 30 days, and the last 15 things the agent did. All from the audit log and the cost records. The Auditor shows reviews done instead.
- **Rights tab.** Every right in plain words, with its scope and whether it asks joe each time. He can take one away and give the same one back. Rights an agent never had can't be added here; the role ceiling still holds.
- **A right joe took away stays away.** `pnpm agents:setup` used to give built-in staff every missing right again.
- **Own monthly limit, in dollars.** It sits under the Town's limits and never raises them. A new limit counts what the agent already spent this month. At the limit its paid work waits, as with the Town's budget.
- **Retire** is for good, asks first, and waits until the agent has no open task.

## Limits

An agent that waits at its own limit holds its current task until next month or until joe changes the limit; the bell says so.
