# 0004 Trading village and sub-departments

Date: 14 Dec 2026. Status: approved by joe.

joe asked for room for future departments, starting with the projects inside his Rowjow Journal app (rowjowjournal.lovable.app). He chose to make them sub-departments of Trading, shown as a **Trading village** rather than a single building.

- Departments can have sub-departments (`departments.parent_id`, already in the schema). Migration 0005 adds six under Trading OS: Trade Journal, Discipline Desk, Trading Academy, Trading Lab, Backtesting, Market Intel. All start `proposed`.
- In the 3D town, any department with sub-departments becomes a village: its own islet at the outer end of its avenue, a bridge back to town, the parent's hall on the village square and one house per sub-department. Its old plot keeps a gateway arch. Adding houses or departments never moves an existing one (`townPlan` in `apps/web/src/town/layout.ts`).
- Trading Lab is watch only. joe: the journal app runs its bots and improves its indicators on its own; the Town takes the indicator information to help the bot. The Town never places, changes or cancels a live order, which keeps the brief's no-live-trades rule.
- Not moved into the village: indicator billing and withdrawals (Finance and Operations) and the app's platform side (Software and Engineering).
- Trading Lab learning loop (`packages/trading-lab`): joe wants it to learn from placed trades and outcomes per indicator and asset, keep the working setups, dump the losing ones and remember old losses so they are not repeated. The bot trades separately in the app and its profits should sustain the Town.
- Delivery: joe chose **fully automatic** (14 Dec 2026). The Lab's keep, dump and avoid list goes to the bot without a per-change approval. Every change is logged in the audit log, and the kill switches still stop it.
- Data: a read-only `trades-feed` edge function in the journal app, with a token in the Town's `.env`. Lovable Cloud gives no direct database access, so a feed is the way in. joe adds it himself.
- Not built yet: the scheduled job that reads the feed and publishes the playbook, the endpoint the bot reads it from, and an owner form to add departments.
