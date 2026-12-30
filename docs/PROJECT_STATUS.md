# Project status

Last updated: 29 Dec 2026.

| Phase | State | Evidence / gate |
| --- | --- | --- |
| 0. Discovery | Done | joe's PC: Windows 10 Pro 19045, i7-4790, 16 GB RAM, GTX 960, Node 26. Docker Desktop and WSL 3.0.5 installed 13 Dec 2026 (restart pending). The separate Headquarters app stays out of scope (joe, 13 Dec 2026). |
| 1. Research and architecture | Approved 13 Dec 2026 | Build plan, data/permission/threat model, open-source register and RD-001..RD-007 all approved by joe. Docs: [ARCHITECTURE](ARCHITECTURE.md), [SECURITY](SECURITY.md). |
| 2. Foundation | Done, merged 14 Dec 2026 (PR 1) | See "Phase 2 acceptance" below. |
| 3. Control plane | Done, merged 14 Dec 2026 (PR 1) | Paperclip adopted under five conditions (joe, 14 Dec 2026; [DECISIONS/0003](DECISIONS/0003-paperclip-pilot-result.md)). Town side built: see "Phase 3 acceptance" below. Gate: joe reviews; a live Paperclip on his PC comes after Docker is running. |
| 4. 3D Town and 2D console | Done, merged 14 Dec 2026 (PR 1) | `apps/web`: isometric pixel-art town drawn from real data, plus a 2D console. See "Phase 4 acceptance" below. The Trading village (PR 2) is in main too. |
| 5. Research and Strategy | Done, merged 14 Dec 2026 (PR 3) | Tool gateway, a LangGraph research worker and the Audit & Review step. First real task run on joe's PC. See "Phase 5 acceptance" below. Since then agents start on their own when a task is assigned (PR 5). |
| 6. Townhall and audit | Done, merged 14 Dec 2026 (PR 5) | joe ran a real Townhall on his PC: it created follow-up tasks from completed reports. See "Phase 6 acceptance" below. |
| 7. More departments | Done, merged 15 Dec 2026 (PRs 6, 7, 11, 14) | Software and Engineering, Video and Media, the Trading OS paper desk, and Finance and Operations. See "Phase 7 acceptance" and [DECISIONS](DECISIONS/) 0005 to 0008. |
| 8. Economic operations | **In progress** | Ideas and projects with budgets and stop rules merged 17 Dec 2026 (PR 19), projects that need only a name merged 22 Dec (PR 27), the Town's own ideas and project steps merged 22 Dec (PR 28), agents that learn from sent-back work merged 22 Dec (PR 30), income per project and budget suggestions merged 22 Dec (PR 31), departments added in the console merged 22 Dec (PR 32). Instructions per agent, with versions, merged 25 Dec (PR 51). Results, rights and an own limit per agent merged 25 Dec (PR 52). A free check of paper trades merged 25 Dec (PR 53). What the Town knows merged 25 Dec (PR 55). Repeating tasks and tasks that wait merged 25 Dec (PR 56). The Town without a window merged 26 Dec (PR 60). The channel desk, the first real income route, merged the same day (PR 61). Agents go on where they stopped (PR 63), half-price answers (PR 65), learning from the videos' views (PR 67) and each agent's own memory (PR 68) merged 26 Dec. A second try for stuck work merged 27 Dec (PR 74). |
| 9. Hardening and scale | In progress | Security review, load test, restore test, failure drills. |
| Income E1. Department ledger | Done, merged 14 Dec 2026 (PR 8, PR 9: bots' demo trades as paper results and evidence) | joe approved stage E1 of the income plan (14 Dec 2026). See "Income stage E1 acceptance" below and [DECISIONS/0006](DECISIONS/0006-department-ledger.md). |

## Free work runs side by side (in review)

Agents hired in the console no longer wait for each other, the Engineer's checks run three at a time, Research reads its pages at once, and the local model works on the processor while a video has the graphics card. No migration. See [DECISIONS/0045](DECISIONS/0045-free-work-side-by-side.md).

## The Engineer's first paper desk change (merged 30 Dec, PR 89)

Written by the Town's Engineer and accepted by its Auditor on 29 Dec: the paper desk skips setups with fewer than 5 trades behind them and gives each coin one reason for being skipped. Improvement tasks now get the whole review notes of the work that was sent back, not the first 600 characters. No migration.

## Blocked work holds up nothing else (merged 29 Dec, PR 87)

A blocked task no longer keeps its department waiting, and in the last three days of a month the Town may use what is left of that month's cap. No migration. See [DECISIONS/0044](DECISIONS/0044-blocked-work-holds-up-nothing.md).

## Code redos that fit the task's limit (merged 29 Dec, PR 86)

Code that was sent back is redone on the stronger model only when the task's own limit can pay for it, and no redo starts that can't be finished. Work that was handed in gets its second try instead of being cancelled. No migration. See [DECISIONS/0043](DECISIONS/0043-redos-that-fit.md).

## Two Engineers, and edits that work on Windows (merged 29 Dec, PR 85)

A second Engineer with the same rights shares the code work. The edits of several lines that never matched on Windows now do. No migration; run `pnpm agents:setup` with the Town stopped. See [DECISIONS/0042](DECISIONS/0042-two-engineers.md).

## Work is not sent back for ever (merged 29 Dec, PR 84)

The Auditor sends one task back three times at most, and only once when the same text comes in again. It goes on with reviews while a Townhall check waits, and the Townhall page says what it waits for. No migration. See [DECISIONS/0041](DECISIONS/0041-no-endless-send-backs.md).

## Fixed costs, and what the Town must earn (merged, PR 78)

joe enters a bill that comes back once, and the Town books it on its day. The Money panel says what the Town must earn in a month to pay for itself, and steps back to earlier months. Migration 0058, no model call. See [DECISIONS/0040](DECISIONS/0040-fixed-costs.md).

## The Town at a glance (merged 27 Dec, PR 77)

The console opens with "The Town now": what is running and whether a restart is safe, what comes next and what holds it up, eight weeks of results, and this month's money. Read from records, no model call, no migration. See [DECISIONS/0039](DECISIONS/0039-town-now.md).

## Stuck work gets a second try by itself (merged 27 Dec, PRs 74 and 76)

A blocked task no longer waits for joe and holds up its department. The Town tries it once more when the budget has room, one at a time, project and video work first. If that fails too, the Town's own work is set aside with its reason and joe's own task is left for him. The Town's own improvements that were stuck for a week are set aside without a second try. No migration. See [DECISIONS/0038](DECISIONS/0038-second-try.md).

## Each agent has its own memory (merged 26 Dec, PR 68)

Every agent remembers what worked, what went wrong and what joe said about its work, and the Town looks there before the agent starts a task. Memories that keep going with sent-back work are dropped. The agent's window has a Memory tab. Migration `0057_agent_memory.sql`. See [DECISIONS/0037](DECISIONS/0037-agent-memory.md).

## The Town learns from the views of its own videos (merged 26 Dec, PR 67)

The Video Lab judges openings and lengths by views after a week when nobody typed in the part watched, and the free scriptwriter gets the opening that works, with other openings tried now and then. Migration `0056_learn_from_views.sql`. See [DECISIONS/0036](DECISIONS/0036-learn-from-views.md).

## Half-price answers for work that can wait (merged 26 Dec, PR 65)

The Town's own tasks and meetings get their Claude answers at half price, mostly within the hour; joe's own tasks are answered at once. A choice in Settings. Migration `0055_half_price.sql`. See [DECISIONS/0035](DECISIONS/0035-half-price-answers.md).

## Agents go on where they stopped (merged 26 Dec, PR 63)

The Researcher, Engineer and Producer save each step of a task, so a task that was cut off doesn't pay for the same model calls twice. Migration `0054_saved_steps.sql`. See [DECISIONS/0034](DECISIONS/0034-saved-steps.md).

## The channel desk

The Town makes the channel's videos, writes their words, plans them and posts them to TikTok through Buffer, by itself. joe can watch, change or cancel each one, or switch it off. See [DECISIONS/0033](DECISIONS/0033-channel-desk.md).

## The Town without a window

The Town starts hidden, so closing a window can't stop it by accident. Settings has a stop for some hours or until joe starts it. See [DECISIONS/0032](DECISIONS/0032-town-without-a-window.md).

## Repeating tasks and tasks that wait (merged 25 Dec 2026, PR 56)

joe can plan a task that comes back every day, week or month, and let a task start by itself once another one is accepted; its agent gets that result. Migration `0052_repeats.sql`. See [DECISIONS/0030](DECISIONS/0030-repeating-and-waiting-tasks.md).

## What the Town knows (merged 25 Dec 2026, PR 55)

A Knowledge page holds joe's notes, which every agent in their scope works by, and facts the Auditor confirmed in a cited page. joe can correct, confirm, remove and bring back each one. Migration `0051_knowledge.sql`. See [DECISIONS/0029](DECISIONS/0029-what-the-town-knows.md).

## Paper trades checked for free (merged 25 Dec 2026, PR 53)

The Auditor checks the paper desk's trades with fixed rules in code, at the prices and the Lab's record of the moment they opened. Claude is only asked about what the rules cannot confirm. No migration. See [DECISIONS/0028](DECISIONS/0028-free-check-of-paper-trades.md).

## An agent's results, rights and own limit (merged 25 Dec 2026, PR 52)

Each agent's window shows its results (30 days and week by week, with cost), what it did last, what it may do, and its own monthly limit. joe can take a right away or give it back, set a limit, and retire an agent. No migration. See [DECISIONS/0027](DECISIONS/0027-agent-results-and-rights.md).

## Your own instructions for each agent (merged 25 Dec 2026, PR 51)

joe can write how an agent should work, in its window. Each text is a version; the tab shows how much work came back with each one, and he can go back. The bell tells him when another version was clearly better. Migration `0050_agent_instructions.sql`. See [DECISIONS/0026](DECISIONS/0026-instructions-with-versions.md).

## Ready for January (merged 24 Dec 2026, PR 45)

Agents wait where they are when the models or the budget are gone, and the bell says why. A paused project no longer holds up the others, failed reviews are tried less often, and the Town starts by itself after a PC restart (`pnpm autostart on`). `apps/api/test/january.test.ts` rehearses the first morning. No migration. See [DECISIONS/0025](DECISIONS/0025-ready-for-january.md).

## Strategy library and joe's indicators in the backtests (merged 24 Dec 2026, PR 43; follow-up PR 44)

The backtest agent now keeps a strategy library (DECISIONS/0024). Each pass it re-checks approved strategies on fresh candles, keeps testing undecided ones and adds 6 new candidates (classic strategies, variations, new combinations). It approves, rejects and retires them by fixed evidence rules with hold-out coins. It also replays joe's own indicators from the rules the journal app sends, checks how many real bot entries the copy finds, and says which are worth including. Migration 0049. New "Strategy library" tab on the trading screen.

## Trading screen and a working Trading village (merged 24 Dec 2026, PR 40)

A new "Trading" tab: the backtest agent replays public candles through three strategies on the coins the bots trade, and joe watches every position, order and result, with learned vs unseen results. The village's houses now hand work to each other, shown on a village board and in the 3D village. No model calls. Migration 0048. See [DECISIONS/0023](DECISIONS/0023-trading-screen-and-village.md).

## A department from a plain sentence (merged 23 Dec 2026, PR 38)

joe describes a department in a sentence and the free local model fills in the form, with goals, rules and risks. Nothing is made until he adds it. No migration. See [DECISIONS/0022](DECISIONS/0022-departments-from-a-sentence.md).

## Alerts, data export and settings (merged 23 Dec 2026, PR 37)

A bell with what needs joe or went wrong, a Settings page, backups on demand, and the Town's work as one ZIP. No migration. See [DECISIONS/0021](DECISIONS/0021-alerts-export-settings.md).

## Comments and files on tasks (merged 23 Dec 2026, PR 36)

joe can add comments and files to a task; its agent and the Auditor read them with the task. Migration `0047_task_notes.sql`. See [DECISIONS/0020](DECISIONS/0020-comments-and-files-on-tasks.md).

## Search and earlier work (merged 23 Dec 2026, PR 35)

A search box over tasks, reports, pages read, projects, ideas, Townhall decisions and lessons. Research starts from the Town's own earlier reports, and the Townhall turns down a repeat of a recent task. Migration `0046_search.sql`. See [DECISIONS/0019](DECISIONS/0019-search-and-earlier-work.md).

## Phase 9, second part: load, restore and failure drills (merged 23 Dec 2026, PR 34)

Tried in the cloud with a made-up year of work (5,000 tasks, 200,000 log entries, 50,000 costs, 322 MB):

- **Load:** every console page answers within 0.1 s, except the full check of the audit log (1.8 s). The task list grew to 4.9 MB and was sent again on every change; it now holds all open tasks and the latest 500 finished ones.
- **Restore:** a backup took 11 s and restored in 9 s with an intact audit chain. Backups were only made by hand; the Town now makes one a day and keeps 14.
- **Database restart:** it ended the whole Town API. The API now stays up and reconnects, and the live view goes on without missing an event (`test/resilience.test.ts`).

Not tried: Windows and Docker Desktop themselves, many people at once (the Town has one owner).

## Phase 9, first part: security check (merged 22 Dec 2026, PR 33)

Three gaps found and closed: page reading could be pointed at this PC through some IPv6 addresses or a name that changes its answer, and login tries sent together got around the limit. A new test sweeps over every API route. See [SECURITY](SECURITY.md).

## Departments from the console (merged 22 Dec 2026, PR 32)

joe can add a department or a village house, change its name and purpose, hire an agent for it, and close or reopen it, without a code change. No migration. See [DECISIONS/0018](DECISIONS/0018-departments-from-the-console.md).

## Income per project (merged 22 Dec 2026, PR 31)

Money can be booked to a project, and each project shows what it really earned, cost and kept. From those results the Town suggests a higher or lower monthly budget; joe answers. Migration `0045_project_money.sql`. See [DECISIONS/0017](DECISIONS/0017-income-per-project.md).

## Agents learn from sent-back work (merged 22 Dec 2026, PR 30)

When the Auditor sends work back it adds one short rule, in the same model call. The Town tries it on that agent's next 5 tasks and keeps it only if less work comes back. Lessons are in the agent's window, each with a switch. Migration `0044_agent_lessons.sql`. See [DECISIONS/0016](DECISIONS/0016-agents-learn-from-sent-back-work.md).

## The Town's own ideas and project steps (merged 22 Dec 2026, PR 28)

joe's goal: departments that earn, learn and improve without his input. See [DECISIONS/0015](DECISIONS/0015-the-towns-own-ideas.md).

| Criterion | How it is shown |
| --- | --- |
| Ideas come from the Townhall's usual two model calls; the Auditor parks weak ones | `apps/api/test/ideas.test.ts` |
| Repeats and business that needs a licence never enter the list; the Chief of Staff sees why earlier ideas were dropped | Same file |
| One research task tests an idea and writes the plan; "Test it" waits for the owner as a project, "Drop it" is remembered | Same file |
| An approved project gets one step at a time, never past its month's budget; follow-ups stay in the project | Same file |
| Console | `apps/web/test/console.test.tsx` |

## Projects and ideas, Phase 8 groundwork (merged, PR 19)

Master prompt Phase 8: opportunity pipeline and projects with budget, owner, problem, validation milestone, metrics, risks and kill criteria. See [DECISIONS/0013](DECISIONS/0013-projects-and-ideas.md).

| Criterion | How it is shown |
| --- | --- |
| Owner only; an idea gets a Research task with a fixed brief | `apps/api/test/projects.test.ts` |
| A project needs every field, spends nothing until approved, then only inside its own budget | Same file |
| Pause and kill stop the project's agents; killed is final and cancels open tasks | Same file |
| Stop rule (deadline or spend limit) pauses by itself; resume refused until the rule changes | Same file |
| Console panel | `apps/web/test/console.test.tsx` |

## Footage edit and quality gate (merged, PR 19)

joe (16 Dec 2026): real quality, catchy, a hook in the first seconds, crazy edits. See [DECISIONS/0012](DECISIONS/0012-footage-edit.md).

| Criterion | How it is shown |
| --- | --- |
| Fast cuts (first by 1.5 s, on the beat), punch-ins, every scene covered exactly | `apps/api/test/footage.test.ts` |
| Only portrait HD Pexels files, cached, with credits; picture style when a scene finds nothing | Same file |
| Real FFmpeg render: 1080x1920, voice-only copy, passes its own quality gate | Same file (runs where FFmpeg is installed) |
| Quality verdict stored and in the report; editing rules tagged for the Video Lab | Same file |
| Producer rewrites once only for script problems | Same file |

## Video Lab (merged, PR 19)

joe (16 Dec 2026): find what's viral, learn why, try it, keep what works, drop what doesn't, repeat. See [DECISIONS/0011](DECISIONS/0011-video-lab.md).

| Criterion | How it is shown |
| --- | --- |
| Trend study from public stats only, winners vs flops, lift stored per rule, key never logged | `apps/api/test/videolab.test.ts` |
| The next video tests the most promising rules, never two of a kind, and no editing rule the renderer can't do yet | Same file |
| Every render is tagged with the rules it really has | Same file |
| joe's real numbers keep or drop a rule; readings can't be edited | Same file |
| Console: topics, study, playbook, results entry | `apps/web/test/console.test.tsx` |

## Trading Lab research (merged, PR 19)

joe (16 Dec 2026): the bot needs to constantly check, try filters and improve; first money route is a tiny real account for a proven bot. See [DECISIONS/0010](DECISIONS/0010-lab-research.md).

| Criterion | How it is shown |
| --- | --- |
| Out-of-sample: learn on older 70%, check on newest 30% | `packages/trading-lab/test/research.test.ts` |
| Filters kept only when they also help on unseen trades | Same file |
| Ready for a tiny real account: backtest bars judged only on past trades, then a forward test | Same file |
| Runs by itself; stores nothing when nothing changed | `apps/api/test/lab.test.ts` |
| Playbook to the bot: decisions only, audited, token never logged | Same file |
| Console shows readiness and filters | `apps/web/test/console.test.tsx` |

## Townhall look-ahead (merged, PR 19)

joe (16 Dec 2026): the Townhall should think ahead about what worked and what can be improved, and set agents to work on it. See [DECISIONS/0009](DECISIONS/0009-townhall-lookahead.md).

| Criterion | How it is shown |
| --- | --- |
| Scorecard per department from records, stored per meeting and never changed | `apps/api/test/lookahead.test.ts` |
| Agenda opens with "What worked, what didn't", compared with the last Townhall | Same test, and `phase6.test.ts` |
| Earlier decisions checked against the number they should move (worked, failed, too early...), final checks not repeated, in the minutes | `lookahead.test.ts` |
| Idle departments get work aimed at their weakest number | `lookahead.test.ts` |
| A Townhall is called weekly while work happens, within the budget pace | `lookahead.test.ts` |

## Townhall autopilot (merged, PR 10)

joe (14 Dec 2026): finished work goes to the Townhall, which answers by itself; only what really needs him waits for him; every agent always has something to do. See [DECISIONS/0007](DECISIONS/0007-townhall-autopilot.md).

| Criterion | How it is shown |
| --- | --- |
| Calls a Townhall by itself when approved work waits | `apps/api/test/autopilot.test.ts` |
| Approves only ungated "implement" work the Auditor agreed with; gated, disputed and "decide" items wait for joe with a reason | Same test; the minutes say who decided each item |
| joe can decide what was left for him after the meeting closed; gated work stays proposed | Same test |
| Stop and the off switch halt it; budget pace and the daily limit pause new work | Same test |
| Idle departments with an agent get one improvement task | Same test |
| Console: switch, daily limit, pace and "Waiting for you" list | `apps/web/test/console.test.tsx` |

## Income stage E1 acceptance (department ledger)

Plan: "ledger_entries table, monthly P&L per department, internal credits, earnings signs in the 3D town, ledger in the Townhall finance item. Tests: append-only, no double booking, credits sum to zero, actual needs a source."

| Criterion | How it is shown |
| --- | --- |
| Append-only | `apps/api/test/ledger.test.ts`: the app role and even the database owner cannot update or delete rows; a mistake is fixed by one reversal, which cannot itself be reversed. |
| No double booking | Same test file: a second booking of the same reference is refused with 409. |
| Credits sum to zero | Internal payments are booked as a pair; a lone half is refused at commit. |
| Actual needs a source | Refused by the API (400) and by the database. |
| Monthly P&L per department | `GET /api/money/pnl`: model costs from `cost_entries` included, USD converted, forecasts apart, owner money not counted as income, sub-departments rolled up. Tested. |
| Townhall | The money item lists profit and loss per department. Tested. |
| Bots' demo trades | Paper results per pair in the money report and Townhall, never counted as income; the Trading Lab's playbook (keep, testing, dump, avoid) in the console. `ledger.test.ts`, `console.test.tsx`. |
| Town and console | Earnings sign on each building label; money table and booking form in the console; the console still works against an API without the ledger. `apps/web/test/console.test.tsx`. |

## Phase 2 acceptance (from the build plan)

| Criterion | How it is shown |
| --- | --- |
| CI green | `.github/workflows/ci.yml`: install, dependency audit, typecheck, all tests against a real Postgres 16. |
| A direct API call without permission is refused and logged | `apps/api/test/api.test.ts`, "direct API calls without permission are refused and logged": anonymous, agent-token, forged-token, ungranted-capability and cross-site calls. Each asserts the HTTP refusal **and** the audit row. |
| Backup restored once | `apps/api/test/backup.test.ts` runs `pnpm db:backup` and `pnpm db:restore` into a separate database and checks the audit hash chain of the restored copy. joe should also do one restore on his PC (see [OPERATIONS](OPERATIONS.md)). |

## Phase 3 acceptance

| Criterion | How it is shown |
| --- | --- |
| Task state machine, enforced server-side | `packages/policy/src/tasks.ts` (pure rules) and `apps/api/src/routes/tasks.ts`. Tests: full run proposed → completed; unknown jumps refused and audited; no self-review; "done" needs an accepted reviewer verdict; work cannot start until approval gates are met; agents off the task cannot move it. |
| Agent lifecycle: create, clone, pause, retire | `routes/owner.ts`. Clone copies only live grants and keeps lineage; retire revokes tokens and grants and terminates the runtime worker. |
| Emergency stop reaches the runtime | Stop sets the Town flag first, then pauses the Paperclip company and agents and cancels live runs. A runtime failure is logged and reported, never undoes the stop. Agents cannot be re-activated while stopped. |
| Stop works with the app down | `sandbox/run-in-sandbox.sh` refuses to start a run while the stop file exists and stops a running sandbox within about 1 s when it appears (10 s grace). Checked by hand with Docker. |
| Kill switches (agent, project, department, provider) | `POST /api/kill-switches`; an agent kill switch also pauses that agent's runtime worker. Tested. |
| Live events for the 3D town | `GET /api/events` (owner only, Server-Sent Events) sends the audit backlog, then every new audit event via Postgres LISTEN/NOTIFY. Tested. |
| Paperclip client contract | `apps/api/test/phase3.test.ts` runs the client against a fake Paperclip: agents created with no create powers and the sandbox adapter, then paused; an agent that comes back with create powers is terminated. |

## Phase 4 acceptance

| Criterion | How it is shown |
| --- | --- |
| The town shows only real data | Buildings come from `/api/departments`, people from `/api/agents`, and what each person does from their tasks (`apps/web/src/town/sim.ts`). Nothing is mocked. Tests: `apps/web/test/town.test.ts`. |
| Every movement maps to a logged change | The town follows `/api/events` (the audit log). Each event refetches only what it changed and flashes the building or person involved. |
| Townhall and Audit & Review stand outside every department | Layout rule and test (`layout.ts`, "keeps the Townhall at the centre…"). |
| Emergency stop on every screen | Header STOP button; while on, the whole town turns red, cars and people freeze, and agents cannot be activated. Test: `apps/web/test/console.test.tsx`. |
| Works without 3D | Without WebGL the app opens the 2D console (approvals, tasks, agents). Tested in jsdom. |
| Runs on joe's GTX 960 | Pixel-ratio 1, low-resolution render target (the pixel-art look also keeps it cheap), Lambert materials only, the 3D code loads only after login. |

## Phase 5 acceptance

Build plan: "one real research task from brief to approved, cited report. Accepted when the task runs through assign, work, review, approve, store; costs recorded; Promptfoo checks pass."

| Criterion | How it is shown |
| --- | --- |
| Assign, work, review, approve, store | `apps/api/test/phase5.test.ts` runs the real worker and auditor code against the real API and database (with a scripted model): owner assigns, the researcher plans, searches, reads and writes, the auditor sends it back once, the researcher revises, the auditor accepts, the owner completes. Reports are stored as versions in `task_reports`; every page read is in `task_sources`. The researcher cannot review its own work. |
| Costs recorded | Every model call books an `actual` cost row against the task and the USD 15 cap (`routes/gateway.ts`). The console shows cost per task and spending against each budget. Tests: cost booking, cap reached (call refused, nothing spent), monthly rollover. |
| Promptfoo checks pass | `apps/api/evals/research.eval.ts` (six cases: the writer cites only its sources, ignores instructions planted in a page, says "unknown" instead of inventing a price; the auditor accepts a sound report and sends back made-up claims and a report that tries to talk it into approval). Runs by hand with a real model: `pnpm eval:research`, well under USD 1. CI tests the graders and prompts on fixtures (`test/evals.test.ts`). Real runs on joe's PC, 14 Dec 2026: all six pass (the auditor first sent back the "sound" fixture twice, rightly, so the fixture was fixed). About $0.41 for three runs. |
| First real task (joe's PC, 14 Dec 2026) | "What are the best free tools for backtesting crypto indicators in 2026?": 5 searches, 30 results, 6 pages read, citation check passed, the Auditor accepted v1 with four minor notes. Cost $0.364, recorded against the task and the cap. |
| Real web research | SearXNG in Docker (`pnpm search:up`); page fetches go through an SSRF guard. Checked here: SearXNG answers JSON searches. |

## Phase 6 acceptance

Build plan: "Agenda, department reports, auditor review with dissent, financial summary, owner decisions that create follow-up tasks. Accepted when a Townhall run produces traceable decisions and recorded dissent."

| Criterion | How it is shown |
| --- | --- |
| Agenda, department reports, financial summary | `POST /api/townhall` builds the agenda from records only (no model): money (actual spending since the last Townhall and each budget, labelled actual), one report per department with activity (finished, open and blocked tasks with the reason), and every approved report not yet discussed. `apps/api/src/routes/townhall.ts`. |
| Approved reports go to the right department | The Chief of Staff (a new agent for the whole Town, outside every department) reads the agenda and proposes 0 to 3 follow-ups per report, each sent to a department as "implement" (the department can do it) or "decide" (you must choose first), with the approval gates it will need. |
| Auditor review with dissent | The Auditor gives a stance on every proposal; dissent is stored in `townhall_dissent`, which the database refuses to change or delete, and goes into the minutes. |
| Owner decisions create follow-up tasks | Approve, reject or defer each proposal. An approved "implement" proposal with no gates becomes a task in that department, linked to the report, and is assigned to its agent, so it starts on its own. A "decide" proposal, or one behind a gate, becomes a proposed task you move on yourself. The approval gates stay as they were. |
| Traceable | Every step is an audit event (`townhall.call`, `.propose`, `.audit`, `.decide`, `.close`), model calls are booked to the meeting, and the minutes list each decision with its dissent and task. Test: `apps/api/test/phase6.test.ts` runs a whole meeting end to end with a scripted model, and checks the audit chain. |
| Stop and budget still apply | The Chief of Staff and Auditor call the model through the same gateway (policy, stop and USD 15 cap). Test: the emergency stop halts the Townhall. |

## Phase 7 acceptance

Build plan: "Engineering, Media, Trading OS (paper only), Finance and Ops, one at a time. Each passes its own permission tests; no live trading path exists."

| Criterion | How it is shown |
| --- | --- |
| The department works | `apps/api/test/phase7.test.ts`: a task runs end to end with a real git repository: workspace, the Engineer writes, the typecheck fails, it fixes it, checks pass, the Town builds the report from the real diff, the Auditor accepts, the owner pushes the `agent/...` branch; `main` is untouched. |
| Its own permission tests | Paths cannot leave the workspace or reach `.env`, `.git`, `.rowjow` or keys; agents not on the task get nothing; the Researcher has no repo or sandbox rights; no writes after hand-in; a push only of exactly the reviewed patch; a rejected change can never be pushed; the emergency stop halts the Engineer before any check runs; the Engineer holds no trading, spending, merge, deploy or send capability. |
| The sandbox is locked down | `apps/api/src/engineering/sandbox.ts`: checks run with no network, no capabilities, read-only root, limits, and offline installs. Checked by hand in Docker on 14 Dec 2026: typecheck, policy, web and worker tests all pass inside it with the network off. |
| No live trading path | Unchanged: G6 is blocked for everyone; no Engineering capability touches trading. |
| Video and Media works | `apps/api/test/media.test.ts`: a task made from an approved report runs end to end: the Producer gets the report, writes a script, the Town voices and renders it, the Auditor accepts it, the owner plays and downloads it (with byte ranges). A sent-back script is rewritten with the Auditor's notes. A missing voice service parks the task with the fix. |
| Its own permission tests | Only the Producer on the task can render; nothing after hand-in; scripts are validated (scenes, length, voices); scene text never reaches the render script; videos are owner-only; the emergency stop refuses a render before any voice is made; the Producer holds no publish, post, repository, sandbox or trading capability. |
| The renderer is locked down | FFmpeg runs in `rowjow-media:1` with no network, no capabilities and a read-only root. Checked by hand in Docker on 14 Dec 2026: a two-scene video rendered with slides and captions. |
| Trading OS paper desk works | `apps/api/test/paper.test.ts`: the owner asks the desk, the Paper Trader proposes trades, the Town opens the valid one at the live price and refuses one that matches the Lab's loss memory, the Auditor accepts, and the Town later closes it at the target (+2R). The owner can close at the live price. The rules for sides, stop distance, reward to risk, dumped setups and stop-first candles are unit-tested, as is the playbook forward test. |
| Its own permission tests | Only the Paper Trader on its own task can open paper trades; at most 3 per task; agents cannot use the owner's desk routes; the emergency stop refuses new trades and pauses closing; market data being down keeps trades open; the Paper Trader holds no trade, funds or broker capability and nobody does. |
| No live trading path | There is no broker, key or order code; only Bybit's public market data endpoint is read. |
| Finance and Operations works | `apps/api/test/finance.test.ts`: the owner asks for the month's report; the Finance Analyst gets the Town's figures (actual and forecast apart, model spend and pace, paper labelled never income), writes the report, the Town appends the figures, the Auditor checks them and accepts. |
| Its own permission tests | Agents cannot reach the ledger routes or book money; the figures route serves only Finance tasks to their analyst or reviewing Auditor; the emergency stop refuses reads; nobody holds spend, budget, funds or trade capabilities. |

## What Phase 2 deliberately does not include

No agent runs, no model calls, no tool executors, no 3D client, no Paperclip. The `/agent/actions` endpoint is the single policy door future tools will go through; today it decides and logs, and executes nothing.

## Open questions for joe

- The month's model budget is used up; joe holds the reset until more savings are in (22 Dec 2026).
- The trades feed still lacks account names on many trades (last checked 16 Dec 2026), and the bot doesn't read the Lab's playbook yet.
- The GitHub repository showed as public on 14 Dec 2026; the plan said private.
