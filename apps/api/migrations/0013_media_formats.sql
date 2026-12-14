-- Video and Media: short vertical videos for Instagram, YouTube Shorts, TikTok
-- and X (joe, 14 Dec 2026), as well as 16:9 videos for watching on a computer.
ALTER TABLE task_media_renders ADD COLUMN format text NOT NULL DEFAULT 'landscape'
  CHECK (format IN ('vertical', 'landscape'));
