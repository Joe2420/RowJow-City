# 0025 Ready for January: waiting instead of giving up, and starting by itself

Date: 24 Dec 2026. Status: merged (PR 45).

## Context

The paid agents get their budget back on 1 January, and joe wants the Town to go on without him. A rehearsal of that first morning (the real API, autopilot and agents, with scripted answers) and a read through the retry code showed where it would get stuck or waste money.

## Decision

**When the models answer nobody, agents wait where they are.** No credit, a refused key, a spend limit, an overloaded provider or no internet used to count as a failure of the task: after three tries it was parked, and two parked tasks stop a department's automatic work. The gateway now tells these apart by Anthropic's error type (`model_unavailable`). The agent asks again after 1, 2, 4, 8 and then every 15 minutes, in the middle of its task, so the plan and the pages it already has are not paid for twice. The same goes for a used-up monthly budget. An emergency stop still ends the work at once. These tries don't count towards the task's own allowance.

**The bell says why.** No credit, a refused key or an unknown model shows at once, with what to do. A busy provider or a lost connection only shows after 30 minutes. It goes away with the next answer. A Townhall or a review that got nowhere for a day shows too.

**One project never holds up the others.** Work of a paused project, or of one that spent its budget, is no longer offered to the agents. Before, the agent was refused on it and stopped there, with all its other tasks waiting behind it.

**Failed reviews and Townhalls are tried less often.** They can't be parked, and each try is paid. After 10 minutes the wait grows to 40 minutes, 3 hours, 11 hours and then a day.

**Money held for a cut-off call is given back** when the API starts. A PC that was switched off during a call used to leave that money marked as used until the month ended.

**The weekly look-back shares a Townhall** with work that is under way, and waits for it for a day at most. On the 1st the Town would otherwise pay for an empty Townhall first and a full one minutes later.

**The Town starts by itself.** `pnpm town` starts Docker, the database and the Town, starts it again after a crash or ten minutes of silence, and never runs twice. `pnpm autostart on` puts a small file in the Windows Startup folder, so it needs no admin rights. The parts are started one by one, because `pnpm dev` left the agents running when one part crashed, and two sets of agents would do paid work twice.

**Department drafts stick to the sentence** (0022). The free model must keep every wish and add no limits of its own. Goals that only count things are dropped, and a goal that the Town can check takes their place when too few are left.

## Not done

A single failed call (a timeout, or an error that may be about that one request) is still tried three times and then parked, as before.
