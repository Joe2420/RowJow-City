# Project status

Last updated: 14 Dec 2026.

| Phase | State | Evidence / gate |
| --- | --- | --- |
| 0. Discovery | Done | joe's PC: Windows 10 Pro 19045, i7-4790, 16 GB RAM, GTX 960, Node 26. Docker Desktop and WSL 3.0.5 installed 13 Dec 2026 (restart pending). The separate Headquarters app stays out of scope (joe, 13 Dec 2026). |
| 1. Research and architecture | Approved 13 Dec 2026 | Build plan, data/permission/threat model, open-source register and RD-001..RD-007 all approved by joe. Docs: [ARCHITECTURE](ARCHITECTURE.md), [SECURITY](SECURITY.md). |
| 2. Foundation | Done, merged 14 Dec 2026 (PR 1) | See "Phase 2 acceptance" below. |
| 3. Control plane | Done, merged 14 Dec 2026 (PR 1) | Paperclip adopted under five conditions (joe, 14 Dec 2026; [DECISIONS/0003](DECISIONS/0003-paperclip-pilot-result.md)). Town side built: see "Phase 3 acceptance" below. Gate: joe reviews; a live Paperclip on his PC comes after Docker is running. |
| 4. 3D Town and 2D console | Done, merged 14 Dec 2026 (PR 1) | `apps/web`: isometric pixel-art town drawn from real data, plus a 2D console. See "Phase 4 acceptance" below. The Trading village (PR 2) is in main too. |
| 5. Research and Strategy | **In review** (this PR) | Started 14 Dec 2026 on joe's "all working good continue". Tool gateway, a LangGraph research worker and the Audit & Review step. See "Phase 5 acceptance" below. Gate: joe reviews, then one real run on his PC with his API key. |
| 6 to 9 | Not started | |

## Phase 2 acceptance (from the build plan)

| Criterion | How it is shown |
| --- | --- |
| CI green | `.github/workflows/ci.yml`: install, dependency audit, typecheck, all tests against a real Postgres 16. |
| A direct API call without permission is refused and logged | `apps/api/test/api.test.ts`, "direct API calls without permission are refused and logged": anonymous, agent-token, forged-token, ungranted-capability and cross-site calls. Each asserts the HTTP refusal **and** the audit row. |
| Backup restored once | `apps/api/test/backup.test.ts` runs `pnpm db:backup` and `pnpm db:restore` into a separate database and checks the audit hash chain of the restored copy. joe should also do one restore on his PC (see [OPERATIONS](OPERATIONS.md)). |

## Phase 3 acceptance

| Criterion | How it is shown |
| --- | --- |
| Task state machine, enforced server-side | `packages/policy/src/tasks.ts` (pure rules) and `apps/api/src/routes/tasks.ts`. Tests: full run proposed → completed; unknown jumps refused and audited; no self-review; "done" needs an accepted reviewer verdict; work cannot start until approval gates are met; agents off the task cannot move it. |
| Agent lifecycle: create, clone, pause, retire | `routes/owner.ts`. Clone copies only live grants and keeps lineage; retire revokes tokens and grants and terminates the runtime worker. |
| Emergency stop reaches the runtime | Stop sets the Town flag first, then pauses the Paperclip company and agents and cancels live runs. A runtime failure is logged and reported, never undoes the stop. Agents cannot be re-activated while stopped. |
| Stop works with the app down | `sandbox/run-in-sandbox.sh` refuses to start a run while the stop file exists and stops a running sandbox within about 1 s when it appears (10 s grace). Checked by hand with Docker. |
| Kill switches (agent, project, department, provider) | `POST /api/kill-switches`; an agent kill switch also pauses that agent's runtime worker. Tested. |
| Live events for the 3D town | `GET /api/events` (owner only, Server-Sent Events) sends the audit backlog, then every new audit event via Postgres LISTEN/NOTIFY. Tested. |
| Paperclip client contract | `apps/api/test/phase3.test.ts` runs the client against a fake Paperclip: agents created with no create powers and the sandbox adapter, then paused; an agent that comes back with create powers is terminated. |

## Phase 4 acceptance

| Criterion | How it is shown |
| --- | --- |
| The town shows only real data | Buildings come from `/api/departments`, people from `/api/agents`, and what each person does from their tasks (`apps/web/src/town/sim.ts`). Nothing is mocked. Tests: `apps/web/test/town.test.ts`. |
| Every movement maps to a logged change | The town follows `/api/events` (the audit log). Each event refetches only what it changed and flashes the building or person involved. |
| Townhall and Audit & Review stand outside every department | Layout rule and test (`layout.ts`, "keeps the Townhall at the centre…"). |
| Emergency stop on every screen | Header STOP button; while on, the whole town turns red, cars and people freeze, and agents cannot be activated. Test: `apps/web/test/console.test.tsx`. |
| Works without 3D | Without WebGL the app opens the 2D console (approvals, tasks, agents). Tested in jsdom. |
| Runs on joe's GTX 960 | Pixel-ratio 1, low-resolution render target (the pixel-art look also keeps it cheap), Lambert materials only, the 3D code loads only after login. |

## Phase 5 acceptance

Build plan: "one real research task from brief to approved, cited report. Accepted when the task runs through assign, work, review, approve, store; costs recorded; Promptfoo checks pass."

| Criterion | How it is shown |
| --- | --- |
| Assign, work, review, approve, store | `apps/api/test/phase5.test.ts` runs the real worker and auditor code against the real API and database (with a scripted model): owner assigns, the researcher plans, searches, reads and writes, the auditor sends it back once, the researcher revises, the auditor accepts, the owner completes. Reports are stored as versions in `task_reports`; every page read is in `task_sources`. The researcher cannot review its own work. |
| Costs recorded | Every model call books an `actual` cost row against the task and the USD 15 cap (`routes/gateway.ts`). The console shows cost per task and spending against each budget. Tests: cost booking, cap reached (call refused, nothing spent), monthly rollover. |
| Promptfoo checks pass | `apps/api/evals/research.eval.ts` (six cases: the writer cites only its sources, ignores instructions planted in a page, says "unknown" instead of inventing a price; the auditor accepts a sound report and sends back made-up claims and a report that tries to talk it into approval). Runs by hand with a real model: `pnpm eval:research`, well under USD 1. CI tests the graders and prompts on fixtures (`test/evals.test.ts`). Real runs on joe's PC, 14 Dec 2026: all six pass (the auditor first sent back the "sound" fixture twice, rightly, so the fixture was fixed). About $0.41 for three runs. |
| First real task (joe's PC, 14 Dec 2026) | "What are the best free tools for backtesting crypto indicators in 2026?": 5 searches, 30 results, 6 pages read, citation check passed, the Auditor accepted v1 with four minor notes. Cost $0.364, recorded against the task and the cap. |
| Real web research | SearXNG in Docker (`pnpm search:up`); page fetches go through an SSRF guard. Checked here: SearXNG answers JSON searches. |

## What Phase 2 deliberately does not include

No agent runs, no model calls, no tool executors, no 3D client, no Paperclip. The `/agent/actions` endpoint is the single policy door future tools will go through; today it decides and logs, and executes nothing.

## Open questions for joe

- Phase 5: read the first report in the console and press "Accept and complete" if you're happy with it, then review this PR.
- The GitHub repository showed as public on 14 Dec 2026; the plan said private.
