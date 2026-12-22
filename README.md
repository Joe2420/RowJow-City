# Rowjow City (The Town)

An AI-agent organisation run by its owner, shown as a persistent, interactive 3D town. Built in owner-approved phases.

**Status:** Phases 0 to 7 are done; Phase 8 (economic operations) is in progress. See [PROJECT_STATUS](docs/PROJECT_STATUS.md).

## Quick start (joe's PC)

```
cp .env.example .env      # then set two long passwords
pnpm install
pnpm db:up && pnpm db:migrate && pnpm owner:create
pnpm dev                  # open http://127.0.0.1:5173 (API on :4100)
```

Full steps: [OPERATIONS](docs/OPERATIONS.md).

## Docs

- [Project status](docs/PROJECT_STATUS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Security](docs/SECURITY.md)
- [Agent governance](docs/AGENT_GOVERNANCE.md)
- [Operations](docs/OPERATIONS.md)
- [Model and cost policy](docs/MODEL_AND_COST_POLICY.md)
- [Dependency audit](docs/DEPENDENCY_AUDIT.md)
- [Open-source register](docs/OPEN_SOURCE_REGISTER.md)
- [Repository decisions](docs/REPOSITORY_DECISIONS.md)
- [Agent toolkit: free tools per agent](docs/AGENT_TOOLKIT.md)
- [Decision records](docs/DECISIONS/)
