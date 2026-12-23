-- The owner's comments and files on a task (master prompt: "comments, task
-- threads, file attachments"). The agent on the task and its Auditor read them
-- with the task. Files are kept in the database, so the daily backup has them.
CREATE TABLE task_comments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id    uuid NOT NULL REFERENCES tasks(id),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX task_comments_task ON task_comments (task_id, created_at);

CREATE TABLE task_files (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id    uuid NOT NULL REFERENCES tasks(id),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  content    bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 5000000),
  -- What an agent can read of it; empty for pictures and other files without text.
  text       text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX task_files_task ON task_files (task_id, created_at);

GRANT SELECT, INSERT, DELETE ON task_comments, task_files TO rowjow_app;
