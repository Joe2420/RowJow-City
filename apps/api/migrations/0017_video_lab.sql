-- Video Lab (joe, 16 Dec 2026): "search for viral videos, get the working
-- ones, see why it worked, learn, implement, continue trying, see what works
-- and why, what did not work and why ... until working, then adjusting."
--
-- The same loop as the Trading Lab, for videos:
--   1. Trend study: public stats of Shorts in joe's topics (YouTube Data API,
--      metadata only; no one else's video is downloaded).
--   2. Rules: what winners do more often than flops (a trend "lift").
--   3. Every render is tagged with the rules it follows or tests.
--   4. joe's real results per platform decide: keep, testing or dump.

CREATE TABLE media_lab_settings (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  topics      text[] NOT NULL DEFAULT ARRAY['trading psychology','crypto trading tips','day trading mistakes','trading discipline'],
  updated_by  text NOT NULL DEFAULT 'system:seed',
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (cardinality(topics) BETWEEN 1 AND 8)
);
INSERT INTO media_lab_settings DEFAULT VALUES;

CREATE TABLE media_trend_studies (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topics      text[] NOT NULL,
  videos      integer NOT NULL,
  -- Per rule: share among winners and flops, and the lift (winner share / flop share).
  lifts       jsonb NOT NULL DEFAULT '{}',
  called_by   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE media_trend_videos (
  study_id      uuid NOT NULL REFERENCES media_trend_studies(id),
  video_id      text NOT NULL CHECK (video_id ~ '^[A-Za-z0-9_-]{6,20}$'),
  topic         text NOT NULL,
  title         text NOT NULL,
  channel       text NOT NULL DEFAULT '',
  published_at  timestamptz NOT NULL,
  duration_s    integer NOT NULL,
  views         bigint NOT NULL,
  likes         bigint,
  comments      bigint,
  views_per_day numeric(14,2) NOT NULL,
  group_name    text NOT NULL CHECK (group_name IN ('winner','middle','flop')),
  features      text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (study_id, video_id)
);

-- The video playbook. Status moves only on joe's real results; the trend lift only orders what to test first.
CREATE TABLE media_rules (
  key           text PRIMARY KEY CHECK (key ~ '^[a-z0-9_]{3,40}$'),
  label         text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('length','hook','title','edit')),
  -- Rules in the same group exclude each other (one length at a time).
  exclusive     text,
  status        text NOT NULL DEFAULT 'testing' CHECK (status IN ('keep','testing','dump')),
  trend_lift    numeric(8,3),
  reason        text NOT NULL DEFAULT '',
  updated_at    timestamptz NOT NULL DEFAULT now()
);
INSERT INTO media_rules (key, label, kind, exclusive) VALUES
  ('len_under_15', 'Under 15 seconds', 'length', 'length'),
  ('len_15_30', '15 to 30 seconds', 'length', 'length'),
  ('len_30_45', '30 to 45 seconds', 'length', 'length'),
  ('len_45_60', '45 to 60 seconds', 'length', 'length'),
  ('hook_number', 'A number in the hook', 'hook', NULL),
  ('hook_question', 'The hook is a question', 'hook', 'hook_style'),
  ('hook_warning', 'Warning hook (stop, never, mistake, wrong)', 'hook', 'hook_style'),
  ('hook_how', 'How or why hook', 'hook', 'hook_style'),
  ('hook_you', 'Speaks to the viewer (you, your)', 'hook', NULL),
  ('title_short', 'Title under 40 characters', 'title', NULL),
  ('edit_fast_cuts', 'A new shot every 1.5 seconds or faster', 'edit', NULL),
  ('edit_zoom_punch', 'Zoom punch on key words', 'edit', NULL),
  ('edit_loop_end', 'Last line loops back into the first', 'edit', NULL),
  ('edit_big_captions', 'Big captions, 2 to 3 words at a time', 'edit', NULL);

-- Which rules each render follows (keep) or tests (testing). Set by the Town, not the Producer.
CREATE TABLE media_render_rules (
  task_id   uuid NOT NULL REFERENCES tasks(id),
  version   integer NOT NULL,
  rule_key  text NOT NULL REFERENCES media_rules(key),
  role      text NOT NULL CHECK (role IN ('follow','test')),
  PRIMARY KEY (task_id, version, rule_key),
  FOREIGN KEY (task_id, version) REFERENCES task_media_renders(task_id, version)
);
CREATE TRIGGER media_render_rules_no_update BEFORE UPDATE OR DELETE ON media_render_rules
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

-- joe's real numbers after posting. Append-only: a later reading is a new row; the newest per platform counts.
CREATE TABLE media_results (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id       uuid NOT NULL,
  version       integer NOT NULL,
  platform      text NOT NULL CHECK (platform IN ('youtube','tiktok','instagram','x')),
  views         bigint NOT NULL CHECK (views >= 0),
  avg_view_pct  numeric(5,2) CHECK (avg_view_pct BETWEEN 0 AND 100),
  likes         bigint CHECK (likes >= 0),
  shares        bigint CHECK (shares >= 0),
  comments      bigint CHECK (comments >= 0),
  hours_live    integer CHECK (hours_live >= 0),
  entered_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (task_id, version) REFERENCES task_media_renders(task_id, version)
);
CREATE TRIGGER media_results_no_update BEFORE UPDATE OR DELETE ON media_results
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

GRANT SELECT, UPDATE ON media_lab_settings TO rowjow_app;
GRANT SELECT, INSERT ON media_trend_studies, media_trend_videos, media_render_rules, media_results TO rowjow_app;
GRANT SELECT, UPDATE ON media_rules TO rowjow_app;
