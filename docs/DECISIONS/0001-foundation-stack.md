# 0001 Foundation stack (Phase 2)

Date: 13 Dec 2026. Status: proposed in the Phase 2 pull request.

- pnpm workspace monorepo, TypeScript, Node 22.
- Fastify + `pg` + plain SQL migrations instead of an ORM: fewer dependencies, schema readable for the Paperclip comparison, database-level guarantees (triggers, CHECKs, grants) written directly.
- The policy check is a pure package with no I/O so it can be reused by the tool gateway, the LangGraph runner and any Paperclip adapter.
- Paperclip, LangGraph and the Claude Agent SDK are not installed yet; they arrive in Phase 3 behind this API, as RD-001 requires.
