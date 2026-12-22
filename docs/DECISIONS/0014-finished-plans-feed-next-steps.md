# 0014 Finished plans feed the next steps

Date: 20 Dec 2026. Status: in review.

## Context

joe (20 Dec): "agents made research, came up with a plan, but there is no one creating new plans based upon that to continue the workflow." On his new PC six accepted reports waited for a Townhall, because the autopilot only calls one while model spending is on pace, and after the credit reset at 13:06 UTC the pace allowed about USD 0.60 while USD 3.10 had been spent. It would only have caught up two days later. The same day he asked that the "New project" form be optional: "if not filled out, make them research it".

## Decision

- **Townhall ahead of pace.** When accepted reports are waiting, the autopilot calls a Townhall even while spending is ahead of pace (at most `AHEAD_OF_PACE_TOWNHALLS_PER_DAY`, 4, per UTC day, as a loop guard), if the hard cap still has `TOWNHALL_RESERVE_USD` (USD 0.75) of room. A Townhall costs about USD 0.25; only the new tasks it creates follow the pace. A Townhall the owner called closes by itself once every proposal is decided, and reports the Auditor accepted still count for a week after the owner archives them. The hard cap in the gateway is unchanged. The meeting's follow-ups that only wait for the pace or the daily limit stay queued and start by themselves once there is room; the console lists them as "Next up, starts by itself", apart from what really needs joe, with a "Start now" button.
- **Projects need only a name.** Every empty plan field goes to Research and Strategy as one research task ("Fill in the project plan: ..."), with what joe wrote and the idea's accepted research as context. The report ends with a "## Project plan" section in a fixed shape. Once the Auditor accepts it, the Town copies the answers into the fields that are still empty, once (`projects.fill_task_id`, `fill_applied_at`, migration `0042_project_fill.sql`). It never overwrites joe's words, keeps the monthly budget at or below the total, and ignores past dates. Approval is refused (`plan_incomplete`) until the plan is whole. joe can edit a proposed project (`PATCH /api/projects/:id`) or ask Research again (`POST /api/projects/:id/research`).
- **Researched ideas move on.** When an idea's research is accepted, the idea moves to "validating" with the report as evidence and a hint to make it a project.
- Copying and moving cost no model calls (they run with the autopilot each minute). The research task costs what any research task costs, under the per-task limits.
- **What the owner approves starts at once**, whatever the pace (his click is the decision); the console says so, with what is left under the cap, while spending is ahead of pace.
- **Engineer answers stay small** (20 Dec: four answers were cut off at the 16,000-token limit, USD 1.87 lost): existing files change through exact find/replace edits instead of whole-file rewrites; a find that doesn't match comes back as a failed check; a cut-off answer parks the task with a plain reason.
- **Project tasks**: an agent's department grant covers its department's project tasks too (the Researcher was refused "Fill in the project plan").
- **G4 at start, Engineering only** (joe chose 20 Dec): a Software and Engineering task marked G4 starts without the owner's click, because the Engineer only changes a sandbox copy on its own branch. Pushing or merging stays owner-only, so G4 is checked where production really changes. Other gates, and G4 in other departments, still ask at start (`apps/api/src/start-gates.ts`).

## 22 Dec 2026: spend less per Townhall

joe is holding off on new budget until the Town spends less, so:

- **Townhalls batch reports.** A meeting costs about $0.25 whatever its size, so the autopilot waits for 3 finished reports (`TOWNHALL_MIN_REPORTS`). It still calls one straight away when no other work is under way (nothing more is coming), and it never makes a report wait more than 6 hours (`TOWNHALL_MAX_WAIT_HOURS`). The console's "Next Townhall:" line says which of these it's waiting on.
- **No repeat improvement tasks.** A department whose last automatic improvement task was rejected or cancelled in the last 3 days gets no new one, since it would likely go the same way.
