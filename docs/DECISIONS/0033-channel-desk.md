# 0033 The Town runs the channel by itself

Date: 26 Dec 2026. Status: accepted (merged 26 Dec 2026, PR 61).

## Context

joe chose growing the video channel as the way to first income, and doesn't want to copy videos and texts by hand: "the twn needs to do that automatically". On a decision card he chose "Post by itself from now on": videos go public on their date without his OK for each one, until he switches that off. He wants TikTok first, then YouTube Shorts, and chose a posting service over TikTok drafts.

TikTok doesn't accept an app that only uploads to its maker's own account, and lets an unapproved app post privately only. So the Town can't post to TikTok directly in public.

## Decision

A **channel desk** (`apps/api/src/channel`, migration `0053_channel.sql`) in fixed code. Every 5 minutes it does what is due:

1. **Topic.** joe's own topics first, then ideas from the free local model, checked against used and sensitive ones.
2. **Video.** The existing Rex and Koda studio makes one video per script; Rex and Koda take turns (joe, 26 Dec, replacing his earlier rule of two versions of every script: it halves the time). It starts by itself only when fewer than 3 videos are ready, between 4:00 and 9:00, with the graphics card idle, and at most twice a night.
3. **Words.** Title, text and hashtags from the local model, checked by rules (length, no links, no invented numbers, no character names). If it fails, the script's own words are used.
4. **Date.** The next free Monday, Wednesday or Friday at 18:00 Luxembourg time, at least 12 hours ahead.
5. **Posting** through [Buffer](https://buffer.com), at most 48 hours before the date, so the PC may be off at 18:00. Every post carries the platform's label for AI-made content.
6. **Results.** Views, likes and comments once a day for 30 days, kept with the Video Lab's results. The most watched titles guide the next topic ideas.

`media.publish` stays behind gate G2. The standing OK is joe's own switch in the console ("Post by itself"), and every hand-over records whether it used that or an approval of the video. No agent can reach the desk.

## What keeps it safe

- A video with a sensitive subject, a studio-owned character name, or an odd length waits for joe's OK, also when posting by itself is on.
- The emergency stop, the department's kill switch, "Post by itself" off and Cancel all take scheduled posts back from Buffer.
- Each step is written down before it happens. When Buffer's answer is lost, the Town looks for the post there and sends it again only once it is sure there is none.
- The planned file's hash is fixed; a changed file is never sent.
- The key stays in `.env`. joe signs in to TikTok at Buffer, so the Town never has his TikTok login.

## Limits

- The Town must be running to take a post back. If it is off, a post already at Buffer (at most 48 hours ahead) goes out; it can be deleted in Buffer.
- Buffer doesn't give the average part watched, which the Video Lab's rules are judged on. Until joe types that in, views alone don't change the playbook.
- The rules catch risky words, not a weak or odd-looking video. The 12 hours are there to look.
- Buffer's free plan holds 10 scheduled posts per channel; the desk uses one or two.
