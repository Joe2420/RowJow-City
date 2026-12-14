# Project status

Last updated: 14 Dec 2026.

| Phase | State | Evidence / gate |
| --- | --- | --- |
| 0. Discovery | Done | joe's PC: Windows 10 Pro 19045, i7-4790, 16 GB RAM, GTX 960, Node 26. Docker Desktop and WSL 3.0.5 installed 13 Dec 2026 (restart pending). The separate Headquarters app stays out of scope (joe, 13 Dec 2026). |
| 1. Research and architecture | Approved 13 Dec 2026 | Build plan, data/permission/threat model, open-source register and RD-001..RD-007 all approved by joe. Docs: [ARCHITECTURE](ARCHITECTURE.md), [SECURITY](SECURITY.md). |
| 2. Foundation | **In review** (this PR) | See "Phase 2 acceptance" below. Gate: joe reviews and merges. |
| 3. Control plane | **In review** (this PR) | Paperclip adopted under five conditions (joe, 14 Dec 2026; [DECISIONS/0003](DECISIONS/0003-paperclip-pilot-result.md)). Town side built: see "Phase 3 acceptance" below. Gate: joe reviews; a live Paperclip on his PC comes after Docker is running. |
| 4. 3D Town and 2D console | Not started | Art direction: isometric 3D pixel-art (approved 13 Dec 2026, [DECISIONS/0002](DECISIONS/0002-pixel-art-direction.md)). |
| 5 to 9 | Not started | |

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

## What Phase 2 deliberately does not include

No agent runs, no model calls, no tool executors, no 3D client, no Paperclip. The `/agent/actions` endpoint is the single policy door future tools will go through; today it decides and logs, and executes nothing.

## Open questions for joe

1. The USD 15 monthly model cap is stored in USD (how you set it and how Anthropic bills). Every other budget is EUR. Keep it in USD, or restate it in EUR?
