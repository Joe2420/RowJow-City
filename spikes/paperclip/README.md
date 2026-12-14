# Paperclip pilot (RD-001 exit test)

Date: 13-14 Dec 2026. Release under test: `paperclipai@2026.1207.0` (upgrade test from `2026.1117.0`).
Where: a throwaway cloud container, never joe's PC. No model calls, no money spent.

## Result: all four exit tests pass, but only with Town-side fixes

| # | Exit test | Result | What it took |
| --- | --- | --- | --- |
| 1 | Town API reads org, tasks and approvals and streams changes | **Pass** | REST reads with a board API key. Live events use `/api/companies/:id/events/ws`, which accepts a **signed-in board session cookie or an agent key, not a board API key**. The Town API has to keep a service login session for the stream. |
| 2 | An agent runs inside Docker through a Paperclip adapter | **Pass** (process adapter) | Paperclip's `process` adapter calls our `run-in-sandbox.sh`, which starts a fresh container with no network, a read-only root, no capabilities, memory and pid limits, and only an allow-listed env. The Claude Agent SDK was not run, because no API key exists yet. |
| 3a | A budget hard stop halts a running agent | **Pass after a fix** | Paperclip cancelled the run within about 10s and refused new wakeups, but **the Docker container kept running**, because killing `docker run` doesn't stop the container. Our launcher now traps the stop and runs `docker stop -t 10` (the 10s grace joe chose). Retest: stopped in 2s. |
| 3b | The emergency stop halts it | **Pass** | Paperclip has **no global emergency stop**. The Town's stop pauses the company and cancels every live run, which stopped the agent in 1s, and new wakeups are refused ("Company is not active"). |
| 4 | Upgrade between two pinned releases in under a day | **Pass** | Going from 2026.1117.0 to 2026.1207.0 applied **62 migrations in about 13s**, data survived, and the full Town contract check passed afterwards. There are no down-migrations, so rollback means restoring the pre-upgrade backup. The old binary started on the newer schema without any warning. |

## Findings that matter for the Town

Unsafe defaults that the Town must override (see `hardened-config.json`):
- Telemetry is on, update checks are on, and sign-up is open.
- `--bind lan` listens on 0.0.0.0 even when the host is set to 127.0.0.1.
- New agents get `canCreateAgents: true` and `canCreateSkills: true`. These can be set to false at creation (they can't be changed later with PATCH). The company flag `requireBoardApprovalForNewAgents` also works.
- With sign-up disabled, the first-admin invite can't create an account. Sign-up has to be on for the bootstrap, then switched off.

Security:
- The adapter process gets the run token, the agent's private key and runtime tool tokens in its environment. The Town launcher must pass none of them into the sandbox. Ours passes only `RUN_ID`, and that was verified.
- An unpriced usage event, such as one from a no-op process agent, triggers a **company hard stop** by default (`unpricedUsagePolicy: block`). That fails closed, which is good for us. Keep `block` for model agents.
- Approvals are a fixed set of types (`hire_agent`, `budget_override_required`, `request_board_approval`, ...). They are not bound to a payload hash and don't map to the gates G1-G7. **The Town's own hash-bound approvals and policy check stay authoritative.** Paperclip approvals are not used for gates.

Fit:
- Roles are a fixed enum (ceo, cto, researcher, ...), and there are no departments. Departments map to projects or reporting lines, and the Town keeps its own role ceilings.
- Budgets are in USD cents. Town budgets stay in EUR, except the provider cap.
- The surface is large: 980 API endpoints, a roughly 3 GB install and Node 24+ only. It changes fast: 62 migrations in 3 weeks.

## Recommendation

By RD-001's own rule, Paperclip passes, so **adopt it as the agent runtime** (heartbeats, runs, adapters, cost events, its board UI), behind the Town API, with these conditions:
1. The Town Postgres stays the system of record for permissions, gates, approvals, audit and the emergency stop (Phase 2 code). Paperclip approvals are not trusted for gates.
2. Agents run only through the Town sandbox launcher. No other adapter is enabled without review.
3. Apply `hardened-config.json`, and create agents with `canCreateAgents: false`, `canCreateSkills: false` and `requireBoardApprovalForNewAgents: true`.
4. Upgrade at most monthly: back up, upgrade, run `contract-check.mjs`, and roll back by restore if anything fails.
5. Revisit (fall back to the custom plane) if a release breaks the contract check twice, as RD-001 already says.

## Files

- `start-paperclip.sh`: runs the pinned release in a container.
- `hardened-config.json`: the config overrides and the unsafe defaults found.
- `run-in-sandbox.sh`: the sandbox launcher the process adapter calls.
- `contract-check.mjs`: every Paperclip call the Town relies on. Run it before and after an upgrade.
- `stop-test.mjs`: exit test 3, the budget and emergency stops against a live sandboxed run.
