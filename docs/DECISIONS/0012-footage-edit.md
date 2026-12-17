# 0012 Footage edit and quality gate

Date: 16 Dec 2026. Status: in review (PR 19).

## Context

joe, 16 Dec 2026: "the actual footage can not be this sloppy ... trending music, catchy vibes, first seconds catch, great quality", and "edits need to be crazy, constantly improving". He chose free stock clips first (no AI video yet). Slide videos with a drifting background don't reach that bar.

## Decision

- **Footage**: vertical shorts are cut from real HD stock video from Pexels (free licence, commercial use allowed, no credit required; we keep a credits.json anyway). Only portrait MP4 files at least 1080 wide, downloaded from Pexels itself, are used. The Town API downloads on joe's PC into `videos/footage` (a cache); the renderer container still has no network. Needs a free `PEXELS_API_KEY` or, since Pexels paused new keys (17 Dec 2026), a free `PIXABAY_API_KEY` (used first when set; Pixabay Content License, commercial use allowed, no credit required). Pixabay has no orientation filter, so the Town takes renditions at least 1080x1920 (portrait HD, or 4K landscape cropped) and caches each search for 24 hours as Pixabay asks. without it, or when any scene finds nothing, the picture style is used and the render says so.
- **The Producer** writes a `footage` search per scene (2 to 5 words of real, filmed things).
- **The edit** (`apps/api/src/media/edit.ts`): a new shot every 1.2 to 2.2 s, cut on the music's beat where one fits; the first cut inside 1.5 s; every other shot punched in 12%; one colour grade for all clips; 30 fps 1080x1920; the hook huge over the first ~2 s; 3-word captions over the whole video with a soft shade. Two files: `video.mp4` with our own music (YouTube) and `video_voice_only.mp4` for adding a trending sound inside TikTok or Instagram, where it is licensed. We never put licensed songs into files.
- **Quality gate**, rule based, no model: length 10 to 60 s, first cut by 1.5 s, 4+ cuts per 10 s, no shot over 3.5 s, hook 1 to 40 characters, 1080x1920, loudness -16 to -12 LUFS, no black frames, no frozen picture (FFmpeg ebur128, blackdetect, freezedetect). Score out of 100, bar 80. A failed gate shows in the hand-in report and fails its checks. If the failure is in the script (length, hook), the Producer rewrites once and renders again before handing in.
- **Learning loop**: footage renders are tagged with the editing rules they apply (`edit_fast_cuts`, `edit_zoom_punch`, `edit_big_captions`), so joe's real results keep or drop them like every other Video Lab rule. The Producer is not asked to "test" editing rules: they are the Town's job.
- Migration `0018_media_footage.sql` adds `footage_clips`, `quality_score`, `quality`, `voice_only` to `task_media_renders`.

## Not now

AI-generated clips (Wan 2.2 etc.), joe's own footage folder, faster-whisper timings for clips with speech (the cost-cuts thread builds that on top of this), automatic trending-sound lookup.
