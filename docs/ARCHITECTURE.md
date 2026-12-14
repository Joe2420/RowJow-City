# Architecture

Source of truth for decisions: the approved build plan, the data/permission/threat model (v0.1) and [REPOSITORY_DECISIONS](REPOSITORY_DECISIONS.md). This file describes what is in the repo now.

## Shape

```
3D Town + 2D console  (Phase 4: React Three Fiber, read-only views + requests)
        │  HTTPS + live events, owner session cookie
        ▼
Town API  apps/api  (Fastify, localhost only)  ◄── agents call /agent/actions with a bearer token
        │  policy check: packages/policy (pure, tested)
        ▼
PostgreSQL 16  (system of record, append-only hash-chained audit log)
        ▲
Paperclip (Phase 3 pilot, behind the Town API, never exposed directly)
LangGraph JS workflows, Claude Agent SDK runs in Docker sandboxes (Phase 3+)
```

Rules the code keeps:

- The UI never decides. Permissions are enforced in the API by one function, `checkPolicy` in `packages/policy/src/check.ts`.
- Every decision, allowed or refused, writes an audit event in the same transaction.
- The audit log is append-only at the database level (triggers plus no UPDATE/DELETE grant for the app role) and hash-chained, with `audit_verify()` to detect tampering.
- The API connects as `rowjow_app`, a least-privilege role. Migrations, backups and restores use the owner connection.
- The emergency stop is checked on every action, from the database flag, per-scope kill switches, and an out-of-band stop file that works when the database is down.

## Repository layout

| Path | What it is |
| --- | --- |
| `packages/policy` | Capabilities (full v1 list), roles and ceilings, gates G1-G7, the policy check, payload hashing. No I/O. |
| `apps/api` | Town API: owner login, owner routes, agent action route, migrations, CLIs (migrate, owner, backup, restore, stop). |
| `apps/api/migrations` | Plain SQL migrations, applied in order by `pnpm db:migrate`. |
| `apps/api/src/gateway`, `routes/gateway.ts` | Tool gateway (Phase 5): model calls, web search, page fetch, task sources and reports, for agents with a bearer token. |
| `apps/worker` | LangGraph JS research worker and the Audit & Review step. Talks only to the Town API; holds no keys. |
| `apps/api/src/routes/townhall.ts`, `apps/worker/src/townhall.ts` | Townhall (Phase 6): agenda from records, Chief of Staff proposals, Auditor stance and dissent, owner decisions that create department tasks. |
| `apps/api/src/media`, `routes/media.ts`, `apps/worker/src/producer.ts` | Video and Media (Phase 7): Kokoro narration, the FFmpeg renderer container, the Producer and the owner-only video player. See [DECISIONS/0006](DECISIONS/0006-video-and-media.md). |
| `apps/api/src/engineering`, `routes/code.ts`, `apps/worker/src/engineer.ts` | Software and Engineering (Phase 7): per-task repository workspaces, the no-network Docker sandbox, the Engineer and the owner's branch push. See [DECISIONS/0005](DECISIONS/0005-engineering-department.md). |
| `apps/api/evals` | Promptfoo checks for the research prompts (run by hand). |
| `docker-compose.yml` | Postgres 16 and SearXNG, both bound to 127.0.0.1. |
| `scripts/check-env.ps1` | Read-only environment inventory for joe's PC. |

## Research flow (Phase 5)

```
owner: create task -> ready -> assign to Researcher
worker (agents:serve, started by pnpm dev; or pnpm agents:run once), every step through the Town API:
  plan -> search (SearXNG) -> pick -> read (safe fetch, stored as task_sources)
       -> write -> citation check --fail--> revise (at most twice)
       -> submit report (task_reports, versioned) -> review
auditor: citation check, then model verdict
  accepted -> approved -> owner completes
  changes_requested -> back to in_progress -> researcher revises
```

## Townhall flow (Phase 6)

```
owner: Call a Townhall -> agenda from records (money, department reports, approved reports not yet tabled)
Chief of Staff (whole Town, no department): proposals, each routed to a department, "implement" or "decide", with gates
Auditor: agree or dissent on each (dissent is permanent)
owner: approve / reject / defer each proposal
  approved "implement", no gates -> task in that department, assigned to its agent, starts on its own
  approved "decide" or gated      -> proposed task for the owner to move on
owner: close -> minutes
```

## Video and Media flow (Phase 7)

```
Townhall sends an approved report to Video and Media (or the owner adds a task) -> assign to Producer
Producer, through the Town API only:
  brief (task + source report) -> script (3-7 scenes) -> render:
    the Town voices each scene (Kokoro, 127.0.0.1) and renders slides + captions with FFmpeg (no network)
  -> hand in: the Town builds the report from the render record -> review
Auditor: the script is checked against the source report
  accepted -> owner watches and downloads in the console (never published by the Town)
```

## Engineering flow (Phase 7)

```
owner (or a Townhall decision): task in Software and Engineering -> assign to Engineer
Engineer, through the Town API only:
  workspace (clone at origin/main, branch agent/...) -> plan -> read files -> write
  -> checks in the sandbox (no network) --fail--> fix (at most twice)
  -> hand in: the Town builds the report from the real diff and check results -> review
Auditor: checks must have passed on this exact patch, then a code review
  accepted -> approved -> owner: "Push branch to GitHub" (agent/... only) -> owner opens and merges the PR
```

## Data model in the database (0001_foundation.sql)

owners, owner_sessions, departments, agents, agent_versions, agent_tokens, permission_grants, projects, tasks, approval_requests, budgets, cost_entries, system_control, kill_switches, audit_events. Townhall records arrived with Phase 6 (0009_townhall.sql: townhall_meetings, townhall_items, townhall_proposals, townhall_dissent); revenue arrives with Phase 8.

Notable constraints: one owner only; tasks cannot be `completed` without a reviewer outcome; `actual` costs must cite a source; approvals expire after 72 hours, are single-use and cannot target G6.

## Why plain SQL and Fastify

Fastify, `pg` and SQL files keep the dependency count low (build plan principle "smallest reliable system") and leave the schema readable for the Paperclip comparison in Phase 3. See [DECISIONS/0001](DECISIONS/0001-foundation-stack.md).
