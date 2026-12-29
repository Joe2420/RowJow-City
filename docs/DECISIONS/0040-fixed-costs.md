# 0040 Fixed costs, and what the Town must earn

Date: 27 Dec 2026. Status: merged (PR 78, 27 Dec 2026).

## Context

The goal is a Town that pays for itself, and the master prompt asks Finance to track subscriptions and break-even (sections 3.5 and 7). The ledger only knew model calls and amounts booked by hand, so a bill that comes back had to be remembered every month. The Money panel also showed the running month only: on 1 January, December's result would have disappeared from view.

## Decision

- **Fixed costs.** joe enters a bill once: name, amount in euros or dollars, monthly or yearly, first day, and the department it is for. The Town books it in the ledger on its day as an actual cost. Migration 0058, `apps/api/src/fixed-costs.ts`.
- **Each date once.** The ledger reference `fixed:<cost>:<day>` is unique, so a restart never books twice. Days missed while the PC was off are each booked on their own date.
- **To pay for itself.** Monthly fixed costs (a yearly bill counts for a twelfth) plus the whole model budget, next to what was really earned this month.
- **Looking back.** The Money panel steps to earlier months.

## Limits

- It records and never pays or cancels anything. The amount is what joe entered, not a bank statement: a price change means stopping the old one and adding a new one. A wrong booking is reversed in the ledger like any other.
- Model calls must not be entered: they are booked call by call. The panel says so.
- Dollars are converted at the Town's fixed rate. Electricity and taxes are only included if joe adds them.
