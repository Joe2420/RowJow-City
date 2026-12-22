# 0013 Projects and ideas (Phase 8 groundwork)

Date: 17 Dec 2026. Status: in review.

## Context

Master prompt, Phase 8 (economic operations): "Maintain an opportunity pipeline with evidence, confidence, expected costs, risks, validation steps and decision status", and "Every project needs an approved budget, owner, target customer/problem, validation milestone, success metrics, risk register and kill criteria". The `projects` table existed since Phase 2 (and the policy already honours project budgets and project kill switches), but nothing used it. joe (16 Dec) wants the Town to start trying to make real money; selling indicators is out (licence).

## Decision

- **Ideas** (`opportunities`, migration `0034_projects_pipeline.sql`): title, problem, customer, idea, evidence notes with links, confidence, an *estimated* cost and upside (always labelled as estimates), risks, validation steps, status idea → researching → validating → approved / parked / dropped. "Ask Research to check it" makes a Research task with a fixed brief (demand evidence, competitors, cost estimates, legal risks including the licence question, a 2 to 4 week demand test with a pass/fail number).
- **Projects** need every field above before they exist, start as `proposed`, and spend nothing until the owner approves. Approval creates the project's own monthly EUR budget with a hard stop; the gateway's existing budget chain enforces it for every task in the project.
- **Stop rule**: a date by which the validation milestone must be met and a total spend limit. The autopilot checks it every minute; when hit, the Town pauses the project (status `paused` plus a project kill switch, audited as `system:projects`). Resuming needs the owner and is refused while the rule is still hit (give a new date or limit). Killing is the owner's alone: the switch stays, the budget closes, open tasks are cancelled.
- Owner-only routes under `/api/opportunities` and `/api/projects`; agents can't create or change either. Console: "Projects and ideas" panel.
- No model calls, no outside effects. Spend counts actual cost entries of the project's tasks.

## Not yet

Agents proposing ideas (now built, see [0015](0015-the-towns-own-ideas.md)), revenue per project and reinvestment suggestions (now built, see [0017](0017-income-per-project.md)), a project card in the 3D town.
