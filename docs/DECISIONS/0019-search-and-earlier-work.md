# 0019 Search, and work the Town already did

Date: 23 Dec 2026. Status: merged 23 Dec 2026 (PR 35).

## Context

The master prompt asks for a search over everything the Town knows (sections 13 and 14) and for agents that don't repeat research (section 12). There was neither. On 20 Dec one topic was researched about five times.

## Decision

**One search box in the header.** It looks through tasks, the latest version of every report, pages read, projects, ideas, Townhall decisions and lessons, and opens what joe clicks. It is Postgres' own text search (migration `0046_search.sql`), so there is no new service and no model call. Every word must be present; the last one may be half typed. Word endings are matched in English only. Only the first 100,000 characters of a page are searchable.

**Research starts from earlier work.** Before planning, the Researcher gets up to two accepted reports on the same subject from the last 180 days. It aims its searches at what they leave open, and the pages they cited are offered to it first. The new report is still written and checked only from pages read for it: an earlier report is never a source, because a mistake in it would then look proven.

**The Townhall doesn't approve the same task twice.** A follow-up whose title nearly equals that of a task from the last 14 days in the same department is turned down, with the reason in the minutes. Cancelled and rejected work may be tried again. This applies only to what the Townhall approves by itself; joe can still order any task.

**A used-up budget is asked about less often.** The agents asked once a minute, and each refusal went into the audit log. The wait now doubles up to 15 minutes, so after a new budget they start within 15 minutes.

## Limits

"Same subject" compares the words in the titles, so the same question in quite different words is missed. How much this saves can only be measured once paid agents run again in January.
