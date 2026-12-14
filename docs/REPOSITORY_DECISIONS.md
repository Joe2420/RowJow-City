# Repository decisions

Architecture decisions on adopting or rejecting tools. All seven below were approved by the owner (joe) on 13 Dec 2026.

| ID | Decision | Rationale | Rejected alternative | Revisit when |
| --- | --- | --- | --- | --- |
| RD-001 | Pilot Paperclip as the control plane, behind a Town API layer | Covers org chart, tasks, budgets, approvals and audit | Custom control plane from day one | The pilot fails the exit test below, or a release breaks the Town twice |
| RD-002 | LangGraph (TypeScript) is the single workflow engine | Postgres checkpoints, interrupts for approvals, no extra cluster | Temporal now; both together | A workflow must survive days of restarts, or Phase 9 |
| RD-003 | Claude Agent SDK for in-app agents, billed through an API key | Sessions, tools, hooks, subagents, MCP; clear billing | Running agents on a personal plan sign-in | Anthropic changes SDK terms |
| RD-004 | Three.js + React Three Fiber 9 + Drei + Zustand, WebGL first | Stable, MIT, same language as the backend | React Three Fiber 10 with WebGPU | R3F 10 ships stable |
| RD-005 | Langfuse self-hosted plus Promptfoo for observability and evals | Cost and trace visibility per agent; regression and red-team tests | A custom tracing table only | Self-hosting Langfuse costs more than it saves |
| RD-006 | Docker sandboxes for every agent run; E2B deferred | Local, reproducible, least privilege | E2B from the start | Sandboxing needs exceed one machine |
| RD-007 | PostgreSQL as the one system of record | Shared by Paperclip, LangGraph and Town services | Separate stores per tool | Only if scale demands it |

## RD-001 conditions

Pin an exact Paperclip version; run only in authenticated mode with signup off; disable telemetry; treat agent configs as reviewed code; run agent adapters inside Docker sandboxes; keep a thin Town API between Paperclip and the 3D client.

## Paperclip pilot exit test (Phase 3)

Within one time-boxed spike, show that:

1. The Town API can read org, task and approval state and stream changes to a test 3D scene.
2. A Claude Agent SDK agent runs inside Docker through a Paperclip adapter.
3. A budget hard stop and the emergency stop both halt it.
4. An upgrade between two pinned releases takes under a day.

If any fails, switch to RD-001's rejected alternative (a smaller custom control plane on PostgreSQL, using Paperclip's data model as a reference).

## Owner settings recorded 13 Dec 2026

- Model usage billed through an API key.
- Monthly model budget cap: USD 15, hard stop (confirmed by the owner 13 Dec 2026).

## RD-001 pilot outcome (14 Dec 2026)

The exit test passed (see `spikes/paperclip/README.md`). joe approved adopting Paperclip 2026.1207.0 as the agent runtime behind the Town API on 14 Dec 2026, under five conditions: the Town stays the system of record for permissions, gates, approvals, audit and the emergency stop; agents run only through the Town sandbox launcher; the hardened config is applied with agents unable to create agents or skills; upgrades are at most monthly, guarded by backup and the contract check; and we fall back after two breaking releases.

## Note

RD-002 supersedes the earlier build-plan recommendation to start without a workflow engine.
