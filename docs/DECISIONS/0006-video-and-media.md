# 0006: Video and Media department

Date: 14 Dec 2026. Status: accepted (joe chose "Narrated videos from reports" first).

## Decision

The second Phase 7 department makes **short narrated explainer videos** from the Town's own work, usually an approved report that the Townhall sends over. Everything runs on joe's PC with no GPU and no paid service:

- **Script**: the Producer agent writes 3 to 7 scenes (slide heading, up to 4 on-screen points, narration) from the task and the source report. One model call, about USD 0.05 to 0.15.
- **Voice**: Kokoro-82M (Apache-2.0) through Kokoro-FastAPI (`ghcr.io/remsky/kokoro-fastapi-cpu:v0.9.2`), bound to 127.0.0.1:8880. Only the Town API calls it.
- **Render**: FFmpeg in our own small image (`sandbox/media/Dockerfile`, Debian FFmpeg + DejaVu fonts), run with no network, no capabilities, a read-only root and limits. Slides in the Town's colours, big burned-in captions, H.264/AAC MP4, plus a separate `.srt`.
- **Formats** (joe, 14 Dec 2026: "instagram, youtube shorts, tiktok videos, maybe x"): **vertical** 1080x1920 shorts of 20 to 60 seconds are the default, with a hook in the first scene and text kept clear of the areas those apps cover with buttons and captions. **Landscape** 1280x720 is used only when a task asks for a longer video to watch on a computer. The report also carries post drafts for YouTube Shorts, TikTok, Instagram and X (titles, captions, hashtags), as text for the owner. Nothing is posted.
- **Review**: the Auditor checks the script against the source report (accuracy, no invented facts, no financial advice, demo-first wording for trading) before the owner sees it.
- **Owner**: watches the draft in the console and downloads the MP4 and captions. **Nothing is published from the Town**: `media.publish` stays behind gate G2 and no agent holds it.

- **Look** (joe, 14 Dec 2026: "not very modern and catchy"): a big hook screen first, word-by-word captions timed to the voice with the spoken word highlighted, a slowly drifting gradient background in one of five themes, text that pops in as it is spoken, and a progress bar. All drawn by FFmpeg from files the Town writes.
- **Style guide**: "Research what goes viral now" (Video and Media panel) asks Research and Strategy for a researched guide to hooks, pacing, captions and posts. Once the Auditor approves it, the Producer follows it. Any other approved report can be chosen with "Use as video style guide".

## Why

- Turns reports nobody reads twice into something watchable, which joe asked for ("the result is not yet used").
- Free and local: the GTX 960 cannot run video models, but Kokoro and FFmpeg run well on the i7 CPU.
- AI-generated video (Wan 2.2, Z-Image on Kaggle) stays possible later as extra scene types; it needs a Kaggle account and manual runs.

## Safety design

- The agent supplies only validated scene text (limits on scenes, length, voices). The Town writes every file, including the render script; scene text reaches FFmpeg only through text files with expansion off, never through a command line.
- Each render is kept with its exact script, voice and file hash (`task_media_renders`, append-only). The report is built by the Town from that record.
- Narration audio is deleted after rendering; only the video and captions are kept, in `videos/<task>/v<n>/` in the RowjowCIty folder (git-ignored).
- Videos are served only to the owner's session, never to agent tokens.
- The emergency stop refuses a render before any voice is recorded and stops a running render within about a second.

## Not now

Publishing to YouTube or social media (G2, needs accounts: G3), music (ACE-Step), AI images or video (Kaggle), voice cloning (consented voices only), a video editor in the console.
