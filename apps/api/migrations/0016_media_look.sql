-- Video and Media, free-tools upgrade (joe, 15 Dec 2026): scene pictures made
-- on Kaggle (FLUX.2 klein 4B) and a music library (ACE-Step 1.5), mixed in by
-- FFmpeg, plus animated chart scenes drawn by Manim. Each render records which
-- music track it used, how many scenes had a picture or a chart, and, for an
-- owner's "render again", which version it re-made.
ALTER TABLE task_media_renders
  ADD COLUMN music text,
  ADD COLUMN pictures integer NOT NULL DEFAULT 0 CHECK (pictures >= 0),
  ADD COLUMN charts integer NOT NULL DEFAULT 0 CHECK (charts >= 0),
  ADD COLUMN rerender_of integer CHECK (rerender_of >= 1);
