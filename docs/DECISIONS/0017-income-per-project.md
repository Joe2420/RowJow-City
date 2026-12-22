# 0017 Income per project, and suggestions to reinvest

Date: 22 Dec 2026. Status: merged (PR 31).

## Context

joe wants departments that earn their own income and grow from it. The ledger knew what each department earned, but not which project earned it, so nothing could say which projects deserve more money.

## Decision

**A ledger row can belong to a project** (migration `0045_project_money.sql`). It then goes to that project's department. Model costs already belong to a project through their task. Reversals keep the project.

**Only real money counts.** A project's result is booked income minus everything it cost: model calls and booked costs, "actual" rows only. Forecasts, paper or demo trading, savings and money joe puts in are left out.

**Booked costs count toward the stop rule.** Before, only model costs did, so a project could pass its total limit with outside costs.

**The Town suggests, joe answers.**

| When | Suggestion |
|---|---|
| It earned back all it ever cost, made a profit in the last 30 days, and used at least half a month's budget in that time | Raise the monthly budget by half of that profit, by at most half the current budget |
| It was proven over 30 days ago, still costs money, and earned nothing for 30 days | Halve the monthly budget |

- A raise also makes room in the total spend limit for three months at the new budget, or the stop rule would pause a project that earns.
- After an answer, yes or no, the next suggestion for that project waits 30 days.
- A yes is refused if the figures changed since joe saw them.
- Unproven projects that earn nothing keep their deadline as the rule.

## What doesn't change

A budget is permission to use model credits. No money moves, the Town's monthly model cap still limits everything together, and agents can't book income or answer suggestions. No model calls are used.

## Not yet

Income is typed in by joe until there are read-only importers for real sources. Raising a budget without a click would be a step on the trust ladder, and needs joe's own decision.
