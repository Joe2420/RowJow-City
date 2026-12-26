-- The channel desk: the Town makes the channel's videos, writes their texts and posts them on their date.
-- joe, 26 Dec 2026: "the twn needs to do that automatically", posting by itself, TikTok first, through a posting service.
CREATE TABLE channel_settings (
  id           boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- Post on the date without the owner's OK per video. joe chose this on 26 Dec 2026; the switch is his.
  auto_publish boolean NOT NULL DEFAULT true,
  -- Make new videos by itself when few are ready.
  auto_make    boolean NOT NULL DEFAULT true,
  platforms    text[] NOT NULL DEFAULT '{tiktok}' CHECK (platforms <@ ARRAY['tiktok','youtube']),
  -- 1 = Monday ... 7 = Sunday
  days         smallint[] NOT NULL DEFAULT '{1,3,5}' CHECK (days <@ ARRAY[1,2,3,4,5,6,7]::smallint[] AND cardinality(days) > 0),
  post_time    text NOT NULL DEFAULT '18:00' CHECK (post_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone     text NOT NULL DEFAULT 'Europe/Luxembourg',
  theme        text NOT NULL DEFAULT 'Everyday habits, focus, sleep and phone use',
  keep_ready   smallint NOT NULL DEFAULT 3 CHECK (keep_ready BETWEEN 1 AND 7),
  -- The hours (local time) in which the Town may start a video by itself.
  make_from    smallint NOT NULL DEFAULT 4 CHECK (make_from BETWEEN 0 AND 23),
  make_to      smallint NOT NULL DEFAULT 9 CHECK (make_to BETWEEN 1 AND 24),
  -- What the posting service last said: its accounts, or why it could not be asked.
  service      jsonb,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
INSERT INTO channel_settings DEFAULT VALUES;

CREATE TABLE channel_topics (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topic      text NOT NULL CHECK (length(topic) BETWEEN 3 AND 300),
  notes      text NOT NULL DEFAULT '',
  made_by    text NOT NULL CHECK (made_by IN ('owner','town')),
  status     text NOT NULL DEFAULT 'new' CHECK (status IN ('new','used','removed')),
  task_id    uuid REFERENCES tasks(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX channel_topics_once ON channel_topics (lower(topic));

-- One video on the schedule. The file's hash is fixed here, so only the video that was looked at can go out.
CREATE TABLE channel_posts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id     uuid NOT NULL,
  version     integer NOT NULL,
  file_sha256 text NOT NULL,
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  caption     text NOT NULL DEFAULT '' CHECK (length(caption) <= 1000),
  hashtags    text[] NOT NULL DEFAULT '{}',
  goes_at     timestamptz NOT NULL,
  state       text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','cancelled')),
  -- Why the Town wants the owner to look first, even when it may post by itself.
  look_first  text,
  approved_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (task_id, version) REFERENCES task_media_renders(task_id, version)
);
CREATE UNIQUE INDEX channel_posts_once ON channel_posts (task_id) WHERE state = 'queued';

-- One post on one platform, written down before each step, so a cut-off never posts twice.
CREATE TABLE channel_deliveries (
  post_id    uuid NOT NULL REFERENCES channel_posts(id),
  platform   text NOT NULL CHECK (platform IN ('tiktok','youtube')),
  status     text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','sending','scheduled','posted','failed')),
  account_id text,
  asset_id   text,
  service_id text,
  body       text,
  due_at     timestamptz,
  tried_at   timestamptz,
  attempts   integer NOT NULL DEFAULT 0,
  error      text,
  url        text,
  posted_at  timestamptz,
  results_at timestamptz,
  PRIMARY KEY (post_id, platform)
);
GRANT SELECT, UPDATE ON channel_settings TO rowjow_app;
GRANT SELECT, INSERT, UPDATE ON channel_topics, channel_posts TO rowjow_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON channel_deliveries TO rowjow_app;
