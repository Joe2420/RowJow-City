-- Phase 5: the first department does real work.
-- Monthly budgets roll over at the start of each calendar month (UTC).
ALTER TABLE budgets ADD COLUMN period_start date NOT NULL DEFAULT date_trunc('month', now())::date;

-- Every page an agent read for a task, as fetched by the tool gateway. The
-- auditor checks citations against these copies, never against the live web.
-- Content is untrusted external data and is always shown as such.
CREATE TABLE task_sources (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id     uuid NOT NULL REFERENCES tasks(id),
  url         text NOT NULL,
  final_url   text NOT NULL,
  title       text NOT NULL DEFAULT '',
  content     text NOT NULL,
  sha256      text NOT NULL,
  fetched_by  uuid NOT NULL REFERENCES agents(id),
  fetched_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX task_sources_task ON task_sources (task_id);

-- Deliverables. A new version never overwrites an old one.
CREATE TABLE task_reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id     uuid NOT NULL REFERENCES tasks(id),
  version     integer NOT NULL,
  author_id   uuid NOT NULL REFERENCES agents(id),
  body_md     text NOT NULL,
  source_ids  uuid[] NOT NULL DEFAULT '{}',
  checks      jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (task_id, version)
);

GRANT SELECT, INSERT ON task_sources, task_reports TO rowjow_app;
