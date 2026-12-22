# 0018 Departments from the console

Date: 22 Dec 2026. Status: merged (PR 32).

## Context

Departments came from migrations and their agents from a setup script, so every new department needed a code change. joe wants the Town to grow, and its ideas and projects will not all fit the first five departments.

## Decision

**joe adds, changes and closes departments in the console.** A new one gets its own building, or a house in another department's village. The town has 10 plots and 18 houses per village.

**Built-in departments stay fixed.** Research and Strategy, Software and Engineering, Video and Media, Trading OS, Trading Lab, and Finance and Operations have work of their own in the code, which finds them by name. Their purpose can change; their name can't, they can't be closed, and they keep their own kind of agent.

**One hired agent per department.** It works like the Researcher: it searches, reads and writes a cited report, and the Auditor checks it. It gets the Researcher's permissions, only inside its own department, and reads the department's purpose with every task. The empty trading village houses can be staffed the same way. Trading stays watch-only: such an agent has no trading permission at all.

**Its key never leaves the PC.** The API writes it to a private file that the worker reads. It isn't returned, shown or logged. If the file can't be written, the hire is undone. The worker picks the new agent up within seconds, without a restart. `pnpm agents:setup` renews these keys with the others.

**Closing is careful and can be undone.** It is refused while there are open tasks, live projects or open houses. Then the building leaves the map, its agents are paused, waiting follow-ups are rejected with the reason, and new work is refused. Nothing is deleted. After reopening, joe activates the agent himself.

## Cost

Adding a department costs nothing. A hired agent makes the Townhall give that department improvement work too, but the daily limit and the monthly cap are shared by the whole Town, so more departments mean the same spending spread over more places.

## Not yet

Agents that do something other than research and writing still need code, because each needs its own tools and checks.
