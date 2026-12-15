# 0008: Finance and Operations staff

Date: 15 Dec 2026. Status: built. This is the fourth and last Phase 7 department.

## Decision

Finance and Operations gets a Finance Lead and a Finance Analyst. This is staffing only, as agreed with the income plan (DECISIONS/0006-department-ledger): that plan owns the ledger, budgets and trust levels, and this department has no schema of its own.

- The owner presses **Write this month's finance report** in the Finance and Operations panel. That creates a task for the Finance Analyst.
- The Town gathers the figures itself (`apps/api/src/routes/finance.ts`):
  - each department's actual and forecast money this month, from `departmentPnl`;
  - last month's net;
  - model spend in USD, with calls, the cap and the month's pace;
  - spend by department and the 5 costliest tasks;
  - paper results, labelled never income: the bots' demo trades and the paper desk.
- The analyst writes a short report from those figures only. The Town then appends the figures as Markdown, so every number can be checked.
- The Auditor compares the text with the same figures before the owner sees it.

## Safety

- The work is read only. The analyst holds `cost.read` (global), `model.invoke`, `task.update` and `doc.draft`.
- `cost.read` was added to the specialist role ceiling. It is low risk: reading cost and budget records.
- Agents cannot reach `/api/money` (owner session only), so no agent can book income. A test checks this.
- No agent holds `spend.commit`, `budget.increase`, `funds.transfer` or `trade.place`, and a test checks that too.
- The figures route only serves Finance and Operations tasks, to the assigned analyst or to the reviewing Auditor. Every read is audited as `finance.read`.
- The emergency stop refuses the analyst's reads.
