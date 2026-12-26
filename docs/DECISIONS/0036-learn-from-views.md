# 0036 The Town learns from the views of its own videos

Date: 26 Dec 2026. Status: merged (PR 67).

## Context

joe wants the video loop to run without him: publish, measure what worked and why, keep or drop, try again (16 Dec), and the whole channel job automatic (26 Dec). The channel desk (0033) reads views, likes and comments, but the Video Lab judged its rules only on the average part watched. The posting service doesn't give that, so nothing was learned unless joe typed it in. Two more gaps: the free scriptwriter of the Rex and Koda studio never saw the playbook, and the weekly trend study still looked at trading shorts while the channel is about everyday habits.

## Decision

- **Views decide until the part watched is known.** A rule with 3 videos with and 3 without a typed-in part watched is still judged on that. Otherwise the views count.
- **Same age.** The first reading 6 to 10 days after posting, per platform.
- **Same time.** Each video is compared with the usual views of the three before it and the three after it, so a growing channel doesn't make every newer idea look good.
- **Not luck.** At least 5 videos with and 5 without the idea, at least 1.5x the views, and a gap of 2.5 standard errors.
- **The free scriptwriter gets the opening.** It is asked for the proven one, and every fourth video for the least used other one. Until one is proven, the openings take turns. It gets fixed wording only, never titles, numbers or claims. Dropped openings are not asked for again.
- **Rex against Koda is shown, not acted on.** joe wants them to take turns.
- **The trend study looks at habits, focus, sleep and phone use** (migration 0056), unless joe set the topics himself.

No model call is added and nothing here can post.

## Limits

- It takes time: with three videos a week, two openings can be told apart after about 6 to 8 weeks at the earliest, and only when the gap is large. In a simulation with ordinary swings between videos, an opening that triples the views was found in about 3 of 4 cases within 40 videos, one that doubles them in about 4 of 10, and an opening without any effect was wrongly called in about 1 of 10. Verdicts are checked again with every new reading.
- Views say how far a platform spread a video, not why. Topic, timing and luck count too.
- If the PC is off for days 6 to 10 after a post, that video doesn't count.
- The small local model doesn't always follow the asked opening. The tags read what the video really has.
