# 0035 Half-price answers for work that can wait

Date: 26 Dec 2026. Status: accepted, merged 26 Dec 2026 (PR 65).

## Context

joe, 25 Dec: the month's budget should get more finished work out of the tokens. Anthropic's batch service answers the same models at half price, with an answer within 24 hours and mostly within the hour. The Town's own tasks and meetings have nobody waiting for them.

## Decision

- The gateway sends the Town's own paid calls through the batch service: tasks that joe didn't ask for himself, and meetings the Town called. His own tasks, tasks he sent back with a note, and his meetings are answered at once.
- Settings has the choice: the Town's own work waits (default), all work waits, or nothing waits. It shows what was saved this month.
- Planning and picking pages stay direct: they cost next to nothing.
- The API fetches answers once a minute and books them at half price. The answer is kept in the database (`model_batches`, migration 0055), so it is there after a restart. The agent asks for it every 30 seconds.
- The budget check is the same as for any call. Half of the worst case is held until the answer is in, also across a restart.
- When the batch service gives no answer (expired, an error, a decline), the same call is made at once at full price.

## Not chosen

- **Many calls in one batch.** The price is the same, and one slow call would hold up the others.
- **Webhooks.** The Town runs on joe's PC and can't be reached from the internet.

## Limits

- Tasks take longer. A lane (the Researcher, the Auditor) does not start another task while it waits inside one.
- A call that was sent is paid for, also when its task is cancelled or the emergency stop is pressed afterwards. No new calls are sent during a stop.
- If the PC goes off in the second between sending and saving the call's id, that call is lost and paid for.
- The model's fallback for declined requests doesn't exist in batches; a decline is redone directly.
- Not tried with the real service yet: that costs money, so it waits for January's budget.

## Update, 29 Dec 2026

- **Off.** The first real use worked: four answers came in about two minutes each. The fifth, the Auditor's check of a Townhall, was still out after a quarter of an hour, and joe doesn't want the Town to wait for answers. The choice in Settings is "off" on his PC since 29 Dec. The code stays, for when it is wanted again.
- **The Auditor never sits and waits.** Its Townhall check was waited for on the spot, so finished reviews were left lying. Now it goes on with reviews and asks again every 30 seconds. The same goes for a check that waits for the budget or the day's share.
- **The Townhall page says it.** While an answer is on its way, the page shows since when, and that it goes on by itself.
