# Dependency audit

Direct dependencies, pinned exactly (versions from the npm registry, 13 Dec 2026). `pnpm audit --audit-level high` runs in CI; it reported no known vulnerabilities at this commit.

| Package | Version | Licence | Why |
| --- | --- | --- | --- |
| fastify | 5.12.9 | MIT | HTTP server for the Town API |
| @fastify/cookie | 11.1.5 | MIT | Owner session cookie |
| pg | 8.23.1 | MIT | PostgreSQL client |
| @node-rs/argon2 | 2.2.2 | MIT | Argon2id password hashing; prebuilt binaries, no compiler needed on Windows |
| zod | 4.6.7 | MIT | Request and config validation |
| typescript (dev) | 7.0.2 | Apache-2.0 | Type checking |
| vitest (dev) | 5.1.2 | MIT | Tests |
| tsx (dev) | 4.23.16 | MIT | Runs TypeScript CLIs and dev server |
| @types/node, @types/pg (dev) | 22.20.8, 8.23.1 | MIT | Types |
| react, react-dom | 19.3.1 | MIT | Console UI (web) |
| three | 0.187.0 | MIT | 3D rendering (RD-004) |
| @react-three/fiber | 9.8.2 | MIT | React renderer for three; v9 is WebGL-first (v10 with WebGPU was beta, so not used) |
| @react-three/drei | 10.7.9 | MIT | Map camera controls only |
| zustand | 5.1.0 | MIT | Console state |
| vite, @vitejs/plugin-react (dev) | 8.4.3, 6.3.1 | MIT | Dev server with the API proxy, and the build |
| jsdom, @testing-library/react (dev) | 31.3.0, 16.3.3 | MIT | Console tests without a browser |

| @anthropic-ai/sdk | 1.20.0 | Apache-2.0 | Model calls from the Town API gateway (Phase 5) |
| @langchain/langgraph, @langchain/core | 1.8.0, 1.5.4 | MIT | Research workflow as a state graph (RD-002) |
| promptfoo (dev) | 0.128.0 | MIT | Prompt checks (RD-005); run with telemetry, update checks and sharing turned off |

Docker images: `postgres:16.11-alpine`, `searxng/searxng:2026.12.12-782b59810` (AGPL-3.0, run unmodified as a separate local service).

Install scripts are blocked by pnpm except for esbuild (used by tsx and vitest).
