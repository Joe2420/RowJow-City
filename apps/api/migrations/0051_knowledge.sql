-- What the Town knows, shared by all agents (master prompt, section 13), in two kinds that never mix:
--   note: the owner's own words, which the agents in its scope work by;
--   fact: a finding the Auditor confirmed in a cited page while accepting a report. It is data, not an order.
CREATE TABLE knowledge (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind           text NOT NULL CHECK (kind IN ('note','fact')),
  text           text NOT NULL CHECK (length(text) BETWEEN 1 AND 400),
  -- Where a note holds; both empty = everywhere.
  department_id  uuid REFERENCES departments(id),
  project_id     uuid REFERENCES projects(id),
  -- Where a fact comes from, and until when it counts as fresh.
  source_task_id uuid REFERENCES tasks(id),
  source_url     text,
  source_title   text,
  checked_at     timestamptz,
  check_by       date,
  corrected_at   timestamptz,
  removed_at     timestamptz,
  removed_by     text CHECK (removed_by IN ('owner','town')),
  removed_why    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (department_id IS NULL OR project_id IS NULL),
  CHECK (kind = 'note' OR (source_task_id IS NOT NULL AND source_url IS NOT NULL AND checked_at IS NOT NULL AND check_by IS NOT NULL)),
  CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
CREATE INDEX knowledge_in_use ON knowledge (kind) WHERE removed_at IS NULL;
CREATE INDEX knowledge_source ON knowledge (source_task_id);

GRANT SELECT, INSERT, UPDATE ON knowledge TO rowjow_app;
