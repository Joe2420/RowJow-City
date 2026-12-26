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

## Added in Phase 5

| Control | Where | Threats |
| --- | --- | --- |
| Tool gateway: agents call models, search and fetch only through the Town API, with policy, stop and budget checks on every call; the API key stays in the API process | `routes/gateway.ts` | T1, T2, T4 |
| Budget hold before each model call (worst case), so parallel calls cannot overshoot the cap | `routes/gateway.ts` | T4 |
| Page fetch guard: http/https on ports 80 and 443 only, DNS resolved and private, loopback and link-local addresses refused (also after each redirect), 2 MB limit, timeouts | `gateway/web.ts` | T2, T8 |
| Web pages are untrusted: stored apart, passed to the model inside `<untrusted_text>` fences, and the prompts tell the model to ignore instructions in them; Promptfoo checks it | `worker/src/prompts.ts`, `evals/` | T11 |
| Reports must cite pages that were actually fetched; the auditor's deterministic check runs before any model verdict | `policy/src/citations.ts`, `worker/src/review.ts` | T6 |
| An agent can only work on tasks it is assigned to; the author cannot review its own report | `routes/gateway.ts`, task state machine | T3 |
| Report Markdown is shown as text, never as HTML; only http(s) links are clickable | `web/src/console/Panels.tsx` | T8 |
| Keys of agents hired in the console go to `.rowjow/department-agents.json` (mode 600, git-ignored); the API never returns or logs them | `departments.ts`, `departments.test.ts` | T2 |
| Agent tokens are written to `.rowjow/agents.json` (mode 600, git-ignored); re-running setup revokes the old ones | `cli/setup-research.ts` | T2 |

## Added in Phase 6

| Control | Where | Threats |
| --- | --- | --- |
| Agents only propose; only the owner decides, and only an owner decision creates a follow-up task | `routes/townhall.ts` | T3 |
| Follow-up tasks keep the approval gates: work behind a gate, or that needs a decision, is created as "proposed" and never auto-assigned; G6 (trading) cannot be proposed at all | `routes/townhall.ts`, migration 0009 | T3, T5 |
| The Chief of Staff can prepare and the Auditor can review only a meeting in their stage, each through a policy check (`townhall.draft`, `dissent.record`) that honours the stop and kill switches | `routes/townhall.ts`, `routes/gateway.ts` | T1, T10 |
| Dissent cannot be edited or deleted (database trigger) | migration 0009 | T6 |
| Reports are passed to the agents as fenced, untrusted text; the prompts tell them to ignore instructions inside | `worker/src/townhall.ts` | T11 |

## Added in income stage E1 (department money ledger)

| Control | Where | Threats |
| --- | --- | --- |
| The ledger only records money; no route pays, charges or moves anything, and G6 is unchanged | `routes/money.ts` | T9 |
| Append-only: UPDATE, DELETE and TRUNCATE refused by trigger (also for the database owner); app role has SELECT and INSERT only; corrections are single reversals that must mirror the original | migration 0030 | T6 |
| No double booking (`external_ref` unique); an actual amount must cite a source | migration 0030, `routes/money.ts` | T6 |
| Internal credits must balance (deferred pair check at commit) | migration 0030 | T6 |
| Only the owner can book money; agents cannot write income for themselves | `routes/money.ts` (owner-only, refusals audited) | T3, T5 |
| Every booking, internal payment and reversal is an audit event | `routes/money.ts` | T6 |

## Added with the Townhall autopilot

| Control | Where | Threats |
| --- | --- | --- |
| The autopilot approves only "implement" proposals with no gate that the Auditor agreed with; everything gated, disputed or needing a decision waits for the owner | `autopilot.ts` (`waitReason`) | T3, T5 |
| Gates are never passed: gated follow-ups stay proposed, and starting one still asks the owner per gate (state machine unchanged at start) | `packages/policy/src/tasks.ts`, `routes/tasks.ts` | T3 |
| Halts on the emergency stop and the owner's off switch; budget pace and a daily cap limit what it can start | `autopilot.ts` | T4, T10 |
| Every automatic decision is audited and marked "by the Townhall" in the minutes | `routes/townhall.ts` | T6 |
| Settings and the waiting list are owner-only | `routes/autopilot.ts`, `routes/townhall.ts` | T5 |

## Added in Phase 7 (Software and Engineering)

| Control | Where | Threats |
| --- | --- | --- |
| The Engineer works only in a per-task clone outside joe's checkout; paths are confined to it and secrets (`.env*`, `.rowjow`, `.git`, keys) are refused | `engineering/workspace.ts` | T2, T3 |
| Agent code runs only in a container with no network, no capabilities, a read-only root and limits; packages are downloaded before any agent change exists, from the base lockfile | `engineering/sandbox.ts` | T1, T2, T7 |
| Only named checks, never a command string from the agent | `engineering/sandbox.ts` | T1 |
| A check result counts only for the exact diff it ran on; the report is built by the Town, not the agent | `routes/code.ts` | T6 |
| No writes once handed in; the owner can push only an accepted, unchanged patch, only to an `agent/...` branch; nothing merges or deploys | `routes/code.ts`, `workspace.ts` | T3, T5 |
| Changes to the Town's own controls are marked protected for the Auditor and owner | `workspace.ts` (`PROTECTED`) | T3 |
| The emergency stop file stops a running check within about a second and refuses new ones | `engineering/sandbox.ts` | T10 |

## Added in Phase 7 (Video and Media)

| Control | Where | Threats |
| --- | --- | --- |
| The Producer supplies only validated scene text; the Town writes all files and the render script, and text reaches FFmpeg only through files with expansion off | `routes/media.ts`, `media/render.ts` | T1 |
| Rendering runs in a container with no network, no capabilities, a read-only root and limits; the voice service listens on 127.0.0.1 only | `media/render.ts`, `docker-compose.yml` | T1, T7 |
| Every render is kept with its exact script and file hash (append-only); the report is built by the Town | `0012_media.sql`, `routes/media.ts` | T6 |
| Videos are served to the owner's session only; agents publish nothing, `media.publish` stays behind G2 and no agent holds it (the channel desk below posts for the owner) | `routes/media.ts`, `setup-research.ts` | T5 |
| The emergency stop refuses a render before any voice is recorded and stops a running render | `routes/media.ts`, `engineering/sandbox.ts` (`runDocker`) | T10 |

## Added with the channel desk (DECISIONS/0033)

| Control | Where | Threats |
| --- | --- | --- |
| Only the channel desk's fixed code can post, and only what the owner approved or his standing switch covers; agents have no route to it and still don't hold `media.publish` (G2) | `channel/desk.ts`, `routes/channel.ts` | T5 |
| The words around a video come from a local model and pass fixed rules; risky subjects wait for the owner | `channel/texts.ts` | T1 |
| The emergency stop and the department's kill switch refuse new posts and take scheduled ones back | `channel/desk.ts` (`takeBackUnwanted`) | T10 |
| The Buffer key is read from `.env`, goes only to Buffer's two fixed addresses, and never reaches the database, logs or answers | `channel/buffer.ts` | T2 |
| Every hand-over, take-back and owner change is audited; a lost answer never leads to a second post | `channel/desk.ts` | T6 |

## Added in Phase 7 (Trading OS paper desk)

| Control | Where | Threats |
| --- | --- | --- |
| Paper only: the desk reads Bybit's public market data endpoint (fixed path, no key) and has no order, broker or account code; `trade.place`, `funds.transfer` and `broker.settings.change` stay blocked by G6 and no agent holds them | `paper/prices.ts`, `setup-research.ts`, `packages/policy` | T5 |
| The Town, not the model, checks every paper trade: playbook setup, loss memory, sides, stop distance, reward to risk, open limits | `paper/engine.ts`, `routes/paper.ts` | T1 |
| Positions and closes are append-only and every open, refusal and close is audited | `0015_paper_desk.sql`, `paper/desk.ts` | T6 |
| The emergency stop refuses new paper trades and pauses closing (it catches up from candle history) | `routes/paper.ts`, `paper/desk.ts` | T10 |

## Added in Phase 7 (Finance and Operations)

| Control | Where | Threats |
| --- | --- | --- |
| The Finance Analyst only reads: figures come from a Town route limited to Finance tasks; the ledger stays owner-only and agents cannot reach `/api/money` | `routes/finance.ts`, `routes/money.ts` | T5 |
| The report's figures are written by the Town and checked by the Auditor; the model cannot change them | `routes/finance.ts`, `worker/src/review.ts` | T1, T6 |
| No agent holds spend, budget, funds or trade capabilities (tested) | `setup-research.ts`, `test/finance.test.ts` | T5 |

## Added in Phase 9 (security check, 22 Dec 2026)

| Control | Where | Threats |
| --- | --- | --- |
| Every route the API has is tried without a login, with the wrong kind of login, on another agent's task and with a broken id; a new route without a check fails the test | `test/security.test.ts` | T3, T5 |
| Page reading refuses every IPv6 way of writing a private address (IPv6 is an allow-list) and checks the address again when it connects, so a name can't change its answer in between | `gateway/web.ts` | T1, T2 |
| Login tries sent at the same moment all count towards the limit of 5 in 15 minutes | `routes/auth.ts` | T8 |

## Added with what the Town knows (25 Dec 2026)

| Control | Where | Threats |
| --- | --- | --- |
| Only the owner reads and changes notes and facts; an agent has no route to them | `routes/knowledge.ts`, `test/knowledge.test.ts` | T3, T5 |
| A fact is kept only when the accepted report cited its page and the page holds its numbers; text with links, markup or orders is refused | `knowledge.ts` | T1, T6 |
| Facts are given as marked data, never as instructions, and never to the step that writes a report | `knowledge.ts`, `routes/gateway.ts` | T1, T6 |

Known and accepted for now: agent keys have no end date (running `pnpm agents:setup` replaces them), and an event stream that is already open stays open after logging out.

## Not yet implemented (planned)

- The worker runs as a local process for now (it holds only agent tokens, no keys). Running it inside the Docker sandbox with a network allow-list comes with the Paperclip runtime on joe's PC.
- 10-second grace then kill for running jobs on emergency stop (Phase 3, with the runner).
- Confirming results from the target system before success is recorded (Phase 3).
- Secret rotation runbook (Phase 3, when the first real secret exists).

## Owner rules

- Use a long, unique owner password (no second factor, by joe's decision Q8).
- Never commit `.env`. Never paste API keys into chat or issues.

## Reporting

Private repo, single owner: report issues to joe directly.
