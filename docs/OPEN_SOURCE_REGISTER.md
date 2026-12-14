# Open-source register

Evaluated repositories and tools for The Town (Rowjow City). Versions are from the npm registry on 13 Dec 2026. Pin exact versions at install time and update this file with every adoption, upgrade or removal.

Decisions: **Adopt** (use as a dependency), **Adapt** (use with hardening or a wrapper), **Reference** (study or cherry-pick, not a dependency), **Defer** (revisit later), **Reject**.

Source document: [The Town: open-source register and recommendation record](https://claude.ai/artifact/9ihQaMykctFM45VAY4S4bC).

| Tool | Role in the Town | Licence | Latest release checked | Decision | Notes |
| --- | --- | --- | --- | --- | --- |
| [Paperclip](https://github.com/paperclipai/paperclip) | Control plane: org, tasks, budgets, approvals | MIT | 2026.1207.0, 8 Dec 2026 | Adapt (adopted 14 Dec 2026) | Pilot passed on 2026.1207.0 with Town-side fixes. Unsafe defaults overridden; Node 24+; ~3 GB install; 62 migrations in 3 weeks. See RD-001 and spikes/paperclip. |
| Claude Agent SDK | Agent runtime inside the app | Anthropic commercial terms (not open source) | 0.3.346, 11 Dec 2026 | Adopt | Billed through an API key. See RD-003. |
| Claude Code | Development tool and Paperclip adapter | Anthropic commercial terms | 2.1.346, 11 Dec 2026 | Adopt | Development use, not a product dependency. |
| Official Claude plugins | Skills and plugins for agents | Not checked | Not checked | Reference | Review each plugin before enabling. |
| Everything Claude Code | Skills, hooks, agent patterns | Not checked | Not checked | Reference | Cherry-pick reviewed items only; never install whole. |
| [LangGraph (JS)](https://github.com/langchain-ai/langgraph) | Multi-step department workflows | MIT | 1.8.0, 12 Dec 2026 | Adopt | Single workflow engine; Postgres checkpointer. See RD-002. |
| [Temporal](https://github.com/temporalio/temporal) | Durable execution platform | MIT | TS SDK 1.28.0, 9 Dec 2026 | Defer | Revisit at Phase 9 via the Temporal LangGraph plugin. |
| DBOS | Postgres-native durable workflows | MIT core | Not checked | Reference | Lighter fallback if LangGraph is overkill. |
| Langfuse | Traces, cost, prompt versions, evals | MIT core; enterprise parts separate | Not checked | Adopt | Now part of ClickHouse; self-hosting remains supported. See RD-005. |
| Promptfoo | Prompt regression and red-team tests | MIT | 0.128.0, 13 Dec 2026 | Adopt | Acquired by OpenAI (Mar 2026); stated to stay open source and multi-provider. |
| Context7 | Current library docs over MCP | MIT | MCP 4.9.9, 10 Dec 2026 | Adopt | Development aid; queries go to a hosted Upstash service. |
| OpenTelemetry Collector | Standard telemetry pipeline | Apache-2.0 | Not checked | Defer | Add once there is more than one service to trace. |
| [three.js](https://github.com/mrdoob/three.js) | 3D engine | MIT | 0.187.0, 30 Oct 2026 | Adopt | Pin the revision. See RD-004. |
| [React Three Fiber](https://github.com/pmndrs/react-three-fiber) | React renderer for three.js | MIT | 9.8.2, 14 Oct 2026 | Adopt | Stay on v9; v10 (WebGPU default) is beta. |
| Drei | R3F helpers: controls, labels, loaders | MIT | 10.7.9, 25 Sep 2026 | Adopt | v11 alpha not yet. |
| Zustand | Client state store | MIT | 5.1.0, 6 Nov 2026 | Adopt | Single store for 3D and 2D views. |
| React Three Postprocessing | Visual effects | MIT | 3.2.2, 21 Oct 2026 | Adopt | Behind a quality toggle only. |
| React Three Rapier | Physics | Not stated on npm | 2.2.0, 3 Nov 2025 | Defer | No release in 13 months; not needed. |
| gltf-transform / gltfjsx | GLB optimisation / component generation | MIT | 4.5.1 (Sep 2026) / 6.5.3 (Nov 2024) | Reference | gltfjsx is stale; prefer gltf-transform. |
| Docker | Agent sandboxes | Apache-2.0 (Engine) | Not checked | Adopt | Default isolation for agent runs. See RD-006. |
| E2B | Cloud code sandboxes | MIT (SDK) | 2.67.1, 30 Nov 2026 | Defer | Only if local Docker proves insufficient. |
| Playwright | End-to-end UI and workflow tests | Apache-2.0 | 1.66.0, 10 Dec 2026 | Adopt | |
| PostgreSQL | System of record | PostgreSQL Licence | Not checked | Adopt | Shared by Paperclip, LangGraph checkpoints and Town services. See RD-007. |

## Not yet checked

Licences and activity for the official Claude plugins, Everything Claude Code, DBOS, the OpenTelemetry Collector, and current Docker and PostgreSQL releases.
