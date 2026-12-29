# Agent governance

Last updated: 25 Dec 2026. How agents are hired, limited, reviewed and retired. It describes what is built; plans are marked "not built".

## Who decides what

| Who | Can | Cannot |
| --- | --- | --- |
| Owner (joe) | Everything below, plus: approve gates, projects and budgets, hire, retire, stop, push code | Approve trading or moving funds (G6 is blocked for everyone) |
| Chief of Staff | Prepare Townhalls: propose follow-ups and suggest ideas | Decide, start work, spend |
| Auditor | Review work and proposals, record dissent | Review its own work, change dissent later |
| Specialists | Do the tasks they are assigned, with their own tools | Work on other tasks, approve anything |
| The Town (code, no model) | Start ungated work the Auditor agreed with, pause projects, hold budgets | Pass a gate, approve a project, resume or stop one for good |

Agent roles have ceilings in `packages/policy/src/roles.ts`; an owner grant can never go above the role's ceiling.

## Lifecycle

- **Hire.** `pnpm agents:setup` creates the staff with the narrowest grants (`apps/api/src/setup-research.ts`), or the owner creates one. Other states: draft, active, paused, retired.
- **Clone.** Owner only. A clone copies only grants that are still valid, starts with the original's current instructions and keeps a link to it.
- **Pause.** Owner, or a kill switch on the agent, its project, its department or the model provider. A paused agent can do nothing.
- **Retire.** Owner only. Tokens and grants are revoked at once; its records stay. In the console the button waits until the agent has no open task.
- **Instructions.** The built-in ones live in `apps/worker/src` and change only through a reviewed code change. On top, the owner can write his own per agent, as versions he can compare and go back to ([0026](DECISIONS/0026-instructions-with-versions.md)). Also, an agent gets short lessons from its own sent-back work; each is tested on its next tasks and kept only if less comes back ([0016](DECISIONS/0016-agents-learn-from-sent-back-work.md)).
- **Memory.** Each agent remembers what worked, what went wrong and the owner's words about its work. The Town looks there before the agent starts a task. It is advice, never a right, and the owner can make an agent forget ([0037](DECISIONS/0037-agent-memory.md)).
- **Notes for everyone.** The owner's notes on the Knowledge page hold for the whole Town, a department or a project. They steer how work is done and never add a right ([0029](DECISIONS/0029-what-the-town-knows.md)).

## Permissions

Every action goes through one check (`packages/policy/src/check.ts`): emergency stop, agent status, known capability, role ceiling, a valid grant in scope, budgets, and an approval where a gate asks for one. Refusals are logged. The Rights tab of an agent lists its grants in plain words; the owner takes one away or gives it back there, and `pnpm agents:setup` leaves a right he took away alone.

| Gate | Covers |
| --- | --- |
| G1 | Spending money, raising a budget |
| G2 | Contacting anyone outside, posting, publishing |
| G3 | Accounts and access |
| G4 | Production: merging, deploying |
| G5 | Sensitive data |
| G6 | Trading and funds: blocked, cannot be approved |
| G7 | Hiring agents, widening permissions |

An approval is for one exact action, once, and expires after 72 hours. Engineering tasks marked G4 may start in the sandbox without a click; pushing the result stays with the owner.

## Work and review

1. A task needs an owner's request, a Townhall decision, or one of the automatic starts below.
2. The assigned agent hands in a result. The Auditor accepts it, sends it back or rejects it. After 3 returned research reports the task waits for the owner.
3. Accepted reports go to a Townhall. The Chief of Staff proposes, the Auditor agrees or dissents, and the autopilot approves only "implement" work with no gate that the Auditor agreed with.

Work that starts by itself, within the daily limit and the budget pace:

- the next step of an approved project;
- research on the best idea the Auditor agreed with;
- an improvement task for an idle department, aimed at its weakest number.

A blocked task holds up only the next step of its own project. The rest of its department and the other departments go on (DECISIONS/0044).

## Projects

A project spends nothing until the owner approves its full plan. Then it has its own monthly budget and a stop rule (a deadline and a total). The Town pauses it when the rule is hit; only the owner resumes it or stops it for good. See [0013](DECISIONS/0013-projects-and-ideas.md), [0014](DECISIONS/0014-finished-plans-feed-next-steps.md) and [0015](DECISIONS/0015-the-towns-own-ideas.md).

## Budgets

The tightest budget on the chain wins: agent, project, department, provider, global. Each task also has its own limit on calls and spend. See [MODEL_AND_COST_POLICY](MODEL_AND_COST_POLICY.md).

## Stopping

The STOP button, `pnpm stop on "reason"` or the stop file halts every agent. Kill switches stop one agent, project, department or provider. See [OPERATIONS](OPERATIONS.md).

## Records

Every action, refusal and decision is in an append-only audit log whose chain can be checked. Dissent and money records cannot be edited.
