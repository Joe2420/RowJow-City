# Project status

Last updated: 13 Dec 2026.

| Phase | State | Evidence / gate |
| --- | --- | --- |
| 0. Discovery | Done | joe's PC: Windows 10 Pro 19045, i7-4790, 16 GB RAM, GTX 960, Node 26. Docker Desktop and WSL 3.0.5 installed 13 Dec 2026 (restart pending). The separate Headquarters app stays out of scope (joe, 13 Dec 2026). |
| 1. Research and architecture | Approved 13 Dec 2026 | Build plan, data/permission/threat model, open-source register and RD-001..RD-007 all approved by joe. Docs: [ARCHITECTURE](ARCHITECTURE.md), [SECURITY](SECURITY.md). |
| 2. Foundation | **In review** (this PR) | See "Phase 2 acceptance" below. Gate: joe reviews and merges. |
| 3. Control plane | **Pilot done, waiting on joe** | Paperclip exit test: 4 of 4 pass with Town-side fixes ([pilot result](../spikes/paperclip/README.md)). Next step depends on joe's adopt or fallback choice. |
| 4. 3D Town and 2D console | Not started | Art direction: isometric 3D pixel-art (approved 13 Dec 2026, [DECISIONS/0002](DECISIONS/0002-pixel-art-direction.md)). |
| 5 to 9 | Not started | |

## Phase 2 acceptance (from the build plan)

| Criterion | How it is shown |
| --- | --- |
| CI green | `.github/workflows/ci.yml`: install, dependency audit, typecheck, all tests against a real Postgres 16. |
| A direct API call without permission is refused and logged | `apps/api/test/api.test.ts`, "direct API calls without permission are refused and logged": anonymous, agent-token, forged-token, ungranted-capability and cross-site calls. Each asserts the HTTP refusal **and** the audit row. |
| Backup restored once | `apps/api/test/backup.test.ts` runs `pnpm db:backup` and `pnpm db:restore` into a separate database and checks the audit hash chain of the restored copy. joe should also do one restore on his PC (see [OPERATIONS](OPERATIONS.md)). |

## What Phase 2 deliberately does not include

No agent runs, no model calls, no tool executors, no 3D client, no Paperclip. The `/agent/actions` endpoint is the single policy door future tools will go through; today it decides and logs, and executes nothing.

## Open questions for joe

1. The USD 15 monthly model cap is stored in USD (how you set it and how Anthropic bills). Every other budget is EUR. Keep it in USD, or restate it in EUR?
2. Adopt Paperclip as the agent runtime (pilot passed), or fall back to the custom control plane?
