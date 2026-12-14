# 0006 Department money ledger (income stage E1)

Date: 14 Dec 2026. Status: built on joe's approval ("Approve e1", 14 Dec 2026). Part of the plan "Department income and gate-loosening plan" (Claude Doc), which keeps the safe build, then adds income per department, then loosens gates slowly on a measured track record.

## Decision

Every department gets a profit and loss account, built from one append-only table, `ledger_entries` (migration 0030), and the costs already in `cost_entries`.

| Rule | How it is enforced |
| --- | --- |
| Nothing leaves the Town | The ledger only records. No route pays, charges or moves money. G6 is unchanged. |
| Append-only | Database trigger refuses UPDATE, DELETE and TRUNCATE, even for the database owner; the app role has SELECT and INSERT only. A mistake is fixed with a reversal (negative amount, same department, kind and status), once. |
| No double booking | `external_ref` (payout id, invoice number) is unique. |
| Actual needs a source | CHECK constraint, and the API refuses it too. |
| Internal credits balance | A deferred constraint trigger checks each pair at commit: one credit, one debit, same amount, two departments. |
| Actual and forecast never mix | Net counts `actual` rows only; forecast and pending are separate columns. Money joe puts in (`owner_transfer`) and savings (`avoided_cost`) are shown but are not income. |
| Agents cannot book income | All `/api/money` routes are owner-only. In E2, read-only importers will write as `importer:<name>`. |
| Model costs are not copied | The `department_money` view reads `cost_entries` live (task's department, else agent's, else the Town), so the two never drift apart. USD is converted at `USD_PER_EUR`. |

Sub-departments roll up into their parent (the Trading village shows the whole village's net). The Townhall money item now lists profit and loss per department since the last meeting and flags departments that spend with no income yet. The 3D town shows an earnings sign on each building (green, grey or red by the last 30 days' net), and the console has a monthly table and a form to book money by hand until the importers exist.

Recording money stays open during an emergency stop: it changes nothing outside the Town, and the record should stay complete.

## Coordination

Agreed with the Phase 7 thread (14 Dec 2026): this plan owns the ledger, per-department budgets and trust levels; Finance and Operations in Phase 7 is staffing only and reads the ledger. Migrations: Phase 7 0011-0019, Trading Lab 0010 and 0020-0029, income plan 0030 and up.

## Not yet (later stages)

- E2: read-only importers (Stripe restricted key from the journal app, the journal trades feed, YouTube Analytics, store payouts), one G5 approval each.
- Internal credits booked automatically when one department uses another's work (today the owner books them).
- E4 trust ladder and E5 self-funding budgets.

## Update, 14 Dec 2026: bots' demo trades are evidence, not income

joe: the journal's Stripe is not active, so it is skipped. The bots trade only on demo accounts, and the only real income should be what the bots make. Paper trades are evidence of which strategy works on which pair, for the bot to use and remember.

- `GET /api/money/pnl` now carries `paper`: bot trades closed in the month from `trading_lab_trades` (manual trades left out), with win rate and a plain pnl sum in each account's own currency, per pair. It is labelled demo everywhere and never enters revenue or net. Trades whose account text says "real" or "live" are counted as `markedReal` and still not counted as income until the feed marks accounts reliably.
- `GET /api/lab/playbook` (owner only, read only) returns the Trading Lab's latest playbook. The console and the Trading Lab side panel show it: strategies that work per pair (keep), still testing, dropped, and the losing conditions the bot remembers to avoid. The learning itself stays in `packages/trading-lab` (Trading thread).
- The Townhall money item lists the paper results per pair.
