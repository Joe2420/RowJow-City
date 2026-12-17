-- Video and Media, footage edit (joe, 16 Dec 2026: "real quality", "edits need
-- to be crazy"). A render made from real stock clips records how many clips
-- it used, the quality gate's score and checks, and whether a voice-only copy
-- was made (for adding a trending sound inside TikTok or Instagram).
ALTER TABLE task_media_renders
  ADD COLUMN footage_clips integer NOT NULL DEFAULT 0 CHECK (footage_clips >= 0),
  ADD COLUMN quality_score integer CHECK (quality_score BETWEEN 0 AND 100),
  ADD COLUMN quality jsonb,
  ADD COLUMN voice_only boolean NOT NULL DEFAULT false;
