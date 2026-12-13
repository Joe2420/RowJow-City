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

Docker image: `postgres:16.11-alpine`.

Install scripts are blocked by pnpm except for esbuild (used by tsx and vitest).
