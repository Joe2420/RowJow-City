# Operations (joe's PC)

## First-time setup

1. Install Node 22 or newer, Git and Docker Desktop (WSL2 backend): `winget install Docker.DockerDesktop`, restart, open Docker Desktop once. Then `corepack enable` to get pnpm.
2. `git clone https://github.com/Joe2420/RowJow-City` into `C:\Users\joe24\Desktop\VsCodium\RowjowCIty`.
3. Copy `.env.example` to `.env` and set two different long random passwords.
4. `pnpm install`
5. `pnpm db:up` (starts Postgres in Docker, localhost only)
6. `pnpm db:migrate`
7. `pnpm owner:create` (asks for username and password; once only)
8. `pnpm dev` (Town API on http://127.0.0.1:4100; `GET /health` returns `{"ok":true}`)

## Everyday

| Task | Command |
| --- | --- |
| All checks | `pnpm check` (Postgres must be running; tests use `TEST_DATABASE_URL`) |
| Backup | `pnpm db:backup` → `backups/rowjow-<time>.dump` |
| Test a restore | `pnpm db:restore backups/<file>.dump` → restores into `rowjow_restore_check` and verifies the audit chain. Never overwrites the live database. |
| Emergency stop without the app | `pnpm stop on "reason"`, `pnpm stop status`, `pnpm stop off` |
| Emergency stop in the app | `POST /api/system/stop {"reason": "..."}`; clear with `POST /api/system/stop/clear {"reason": "..."}` |
| Verify audit log | `GET /api/audit/verify` |

Running tests locally: create a database `rowjow_test` and set `TEST_DATABASE_URL` and `TEST_APP_DATABASE_URL` (see `apps/api/test/helpers.ts`). Tests wipe that database; never point them at `rowjow`.
