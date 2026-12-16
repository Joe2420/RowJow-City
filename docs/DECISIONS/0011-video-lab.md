# 0011: The Video Lab, a learning loop for videos

Date: 16 Dec 2026. Status: proposed.

## Why

joe, 16 Dec 2026: "search for viral videos, get the working ones, see why it worked, learn, implement, continue trying, see what works, why, what did not work, why ... retry, continue until working, then adjusting." And: "edits need to be crazy, constantly improving, checking what is trending and working". Master prompt 3.3 asks for trend research, a quality reviewer and decisions from evidence, not vanity metrics.

## Decision

This is the same loop as the Trading Lab, for videos. It makes no model calls.

1. **Trend study, weekly** (or on demand) when `YOUTUBE_API_KEY` is set. For each of joe's topics (editable in the console), it takes the most-viewed short videos of the last 30 days, using **public metadata only** from the official YouTube Data API v3: title, length, views, likes and publish date. Nobody's video is downloaded (YouTube's terms forbid it). That uses about 400 quota units a week out of the free 10,000 a day.
2. **Winners vs flops**: the top 20% by views per day against the bottom 40%. For each rule (length band, number in the hook, question hook, warning hook, how/why hook, speaking to "you", short title), the *lift* is how much more often winners use it, with +1 smoothing. Search results lean towards popular videos, so the lift only **orders what to test first**. It never decides on its own.
3. **The video playbook** (`media_rules`): every rule is *keep*, *testing* or *dump*. The Producer's brief says which rules to follow (kept) and which one or two to test (the most promising untested ones, never two lengths or two hook styles at once). Editing rules (fast cuts, zoom punches, loop endings, big captions) are listed but are only offered once the renderer can do them, so no video is tagged with something it doesn't do.
4. **Every render is tagged with what it really has**: its length band from the finished video, and its hook rules from scene 1's heading (`media_render_rules`, append-only).
5. **joe's real numbers decide.** After posting, joe types in views and average % watched per platform in the console (append-only; the newest reading per platform counts). A rule becomes **keep** when videos with it are watched at least 5 points longer than videos without it, over 3 or more videos each, and **dump** when they're watched 5 points less. Dumped rules are left out of later videos. Every change is audited.

## Not in this step

- The editing work itself (stock footage, beat cuts, zoom punches, colour match, quality gate, a no-music export for trending sounds) is the next PR. Its rules switch on as each piece lands.
- Reading results automatically from joe's own channel (YouTube Analytics, read-only) needs joe to connect his account (gate G3), so it comes later.
- Trending sounds: hit songs are licensed only inside TikTok and Instagram, so the Town will suggest a sound and export a version without music. It never puts a licensed song in the file.
