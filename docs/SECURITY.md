# Security

Threat model: see "The Town: data model, permissions and threat model (v0.1)" (threats T1-T11). This file lists what is implemented.

## Implemented in Phase 2

| Control | Where | Threats |
| --- | --- | --- |
| Single policy check for every agent action: emergency stop, agent status, known capability, G6 block, role ceiling, scoped unexpired grant, hard budgets, hash-bound approval | `packages/policy/src/check.ts`, `apps/api/src/routes/agent.ts` | T1, T3, T4, T9, T10 |
| Approval bound to a server-computed sha256 of the exact action; single-use; 72 h expiry; only an owner session can decide; frozen during an emergency stop | `approval_requests`, `routes/owner.ts` | T1, T3 |
| G6 trading and funds blocked for everyone, including grants and approvals; the database cannot even store a G6 approval | `capabilities.ts`, CHECK constraint | T9 |
| Agents cannot approve, grant, or set/clear the stop: no capability exists for these; owner routes refuse agent tokens and log it | `routes/owner.ts`, tests | T3, T5 |
| Owner grants are capped at the role ceiling | `POST /api/agents/:id/grants` | T5 |
| Append-only, hash-chained audit log; app role has no UPDATE/DELETE; `audit_verify()` | `0001_foundation.sql`, `0003_app_role.sql` | T6 |
| Secrets redacted from audit arguments and request logs | `audit.ts`, Fastify logger redact | T2, T8 |
| Owner password hashed with Argon2id; session token stored only as a hash; httpOnly, SameSite=Strict cookie (Secure in production); 5 failed logins per 15 min per IP | `auth.ts`, `routes/auth.ts` | T8 |
| Cross-site requests to state-changing routes refused; JSON bodies only | `app.ts` | T8 |
| API and Postgres listen on 127.0.0.1 only | `config.ts`, `docker-compose.yml` | T8 |
| Out-of-band emergency stop file | `pnpm stop on "reason"` | T10 |
| Exact dependency versions, lockfile, `pnpm audit` in CI, install scripts blocked except esbuild | `.npmrc`, `pnpm-workspace.yaml`, CI | T7 |

## Not yet implemented (planned)

- Tool gateway, secret injection at call time, sandbox network allow-lists (Phase 3).
- 10-second grace then kill for running jobs on emergency stop (Phase 3, with the runner).
- Confirming results from the target system before success is recorded (Phase 3).
- Secret rotation runbook (Phase 3, when the first real secret exists).

## Owner rules

- Use a long, unique owner password (no second factor, by joe's decision Q8).
- Never commit `.env`. Never paste API keys into chat or issues.

## Reporting

Private repo, single owner: report issues to joe directly.
