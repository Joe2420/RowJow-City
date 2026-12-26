# 0032 The Town runs without a window

Date: 26 Dec 2026. Status: merged 26 Dec 2026 (PR 60).

## Context

The Town ran in a minimised window, and closing that window stopped it. On 25 Dec it was off from 20:30 to 01:49 (local time); its log shows it was stopped from its window, a few minutes after a game seems to have started. It may have been an accident, or joe freeing the PC for the game. Both should work: no accident, and an easy stop.

## Decision

- `Start the Town.cmd` in the project folder starts `pnpm town` hidden. The Windows Startup file only calls it, so later changes to how the Town starts need no new Startup file.
- Stopping is a choice in the Town: Settings, "Stop the Town for now", for some hours or until joe starts it. For a stop with a time, the small program that keeps the Town running stays and starts everything again when the time is over, Docker included. Starting the Town by hand ends the wait.
- The request goes over the local pipe that `pnpm town:stop` already uses. Only a logged-in owner can send it, and it is in the audit log.
- `pnpm town` in a terminal still shows its output in that window.

## Limits

- Docker and the video programs keep running during a stop.
- Work that is under way is cut off, as with `pnpm town:stop`; the agents go on with their tasks when the Town is back (since 0034 from their last saved step).
- When the Town can't start, there is no window that says so. The reason is in `.rowjow/town.log`.
