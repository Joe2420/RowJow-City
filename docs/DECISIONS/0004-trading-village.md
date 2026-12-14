# 0004 Trading village and sub-departments

Date: 14 Dec 2026. Status: approved by joe.

joe asked for room for future departments, starting with the projects inside his Rowjow Journal app (rowjowjournal.lovable.app). He chose to make them sub-departments of Trading, shown as a **Trading village** rather than a single building.

- Departments can have sub-departments (`departments.parent_id`, already in the schema). Migration 0005 adds six under Trading OS: Trade Journal, Discipline Desk, Trading Academy, Trading Lab, Backtesting, Market Intel. All start `proposed`.
- In the 3D town, any department with sub-departments becomes a village: its own islet at the outer end of its avenue, a bridge back to town, the parent's hall on the village square and one house per sub-department. Its old plot keeps a gateway arch. Adding houses or departments never moves an existing one (`townPlan` in `apps/web/src/town/layout.ts`).
- Trading Lab is watch only. joe: the journal app runs its bots and improves its indicators on its own; the Town takes the indicator information to help the bot. The Town never places, changes or cancels a live order, which keeps the brief's no-live-trades rule.
- Not moved into the village: indicator billing and withdrawals (Finance and Operations) and the app's platform side (Software and Engineering).
- Not built yet: a read connection to the journal app's indicator data, and an owner form to add departments. Both come in a later phase.
