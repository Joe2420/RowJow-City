-- Agents learn from work that is sent back (joe's goal: departments that learn and
-- improve without his input). The Auditor adds one short rule in the same model call
-- as its review. The Town tries it on the agent's next tasks and keeps it only if
-- less of that agent's work comes back.
CREATE TABLE agent_lessons (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id       uuid NOT NULL REFERENCES agents(id),
  text           text NOT NULL CHECK (length(text) BETWEEN 1 AND 240),
  source_task_id uuid REFERENCES tasks(id),
  status         text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','testing','kept','dropped','off')),
  -- The agent's results when the test began: its latest reviewed tasks, and how many were sent back.
  before_tasks   integer CHECK (before_tasks > 0),
  before_back    integer CHECK (before_back >= 0 AND before_back <= before_tasks),
  result         text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now(),
  started_at     timestamptz,
  decided_at     timestamptz,
  CHECK (status <> 'testing' OR (before_tasks IS NOT NULL AND before_back IS NOT NULL))
);
-- One at a time, or nobody can tell which lesson made the difference.
CREATE UNIQUE INDEX agent_lessons_one_test ON agent_lessons (agent_id) WHERE status = 'testing';
CREATE INDEX agent_lessons_agent ON agent_lessons (agent_id, status);

-- Tasks whose first report was written with the lesson in hand.
CREATE TABLE agent_lesson_uses (
  lesson_id uuid NOT NULL REFERENCES agent_lessons(id) ON DELETE CASCADE,
  task_id   uuid NOT NULL REFERENCES tasks(id),
  used_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (lesson_id, task_id)
);
CREATE INDEX IF NOT EXISTS task_reports_author ON task_reports (author_id);

GRANT SELECT, INSERT, UPDATE ON agent_lessons TO rowjow_app;
GRANT SELECT, INSERT ON agent_lesson_uses TO rowjow_app;
