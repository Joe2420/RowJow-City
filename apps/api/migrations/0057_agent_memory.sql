-- Each agent's own memory (joe, 26 Dec 2026): what worked, what went wrong, and what
-- the owner said about its work. The Town looks in it before the agent starts a task.
CREATE TABLE agent_memories (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id       uuid NOT NULL REFERENCES agents(id),
  kind           text NOT NULL CHECK (kind IN ('works','avoid')),
  -- auditor: a rule from accepted work; owner: the owner's own words; townhall: how a proposal turned out.
  source         text NOT NULL CHECK (source IN ('auditor','owner','townhall')),
  text           text NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
  source_task_id uuid REFERENCES tasks(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  removed_at     timestamptz,
  -- results: work done with it came back more often; town: made room, or its report was turned down.
  removed_by     text CHECK (removed_by IN ('owner','results','town')),
  removed_why    text,
  CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
CREATE INDEX agent_memories_in_use ON agent_memories (agent_id, created_at) WHERE removed_at IS NULL;
CREATE INDEX agent_memories_task ON agent_memories (source_task_id);

-- One look per agent and task, made before the work starts; the agent keeps what was found until the task is done.
CREATE TABLE agent_memory_checks (
  agent_id   uuid NOT NULL REFERENCES agents(id),
  task_id    uuid NOT NULL REFERENCES tasks(id),
  checked_at timestamptz NOT NULL DEFAULT now(),
  -- False when a report was already written before the look: its result says nothing about the memory.
  counts     boolean NOT NULL,
  PRIMARY KEY (agent_id, task_id)
);
CREATE TABLE agent_memory_uses (
  memory_id uuid NOT NULL REFERENCES agent_memories(id) ON DELETE CASCADE,
  task_id   uuid NOT NULL REFERENCES tasks(id),
  PRIMARY KEY (memory_id, task_id)
);
CREATE INDEX agent_memory_uses_task ON agent_memory_uses (task_id);

GRANT SELECT, INSERT, UPDATE ON agent_memories TO rowjow_app;
GRANT SELECT, INSERT ON agent_memory_checks, agent_memory_uses TO rowjow_app;

-- What the owner already said about sent-back work is the first thing each agent remembers.
INSERT INTO agent_memories (agent_id, kind, source, text, source_task_id, created_at)
SELECT DISTINCT ON (w.author_id, n.note) w.author_id, 'avoid', 'owner', n.note, e.target_id::uuid, e.occurred_at
  FROM audit_events e
  CROSS JOIN LATERAL (SELECT left(btrim(regexp_replace(e.args_summary->'review'->>'notes', '^From the owner:\s*', '')), 500) AS note) n
  JOIN LATERAL (SELECT r.author_id, r.checks FROM task_reports r WHERE r.task_id::text = e.target_id AND r.created_at <= e.occurred_at ORDER BY r.version DESC LIMIT 1) w ON true
 WHERE e.target_type = 'task' AND e.action = 'task.transition' AND e.outcome = 'succeeded' AND e.actor_type = 'owner'
   AND e.args_summary->'review'->>'verdict' IN ('changes_requested','rejected') AND e.args_summary->'review'->>'notes' LIKE 'From the owner:%'
   AND w.checks->>'kind' IS DISTINCT FROM 'paper'
   AND n.note <> '' AND n.note NOT LIKE 'The owner was not happy with this answer%'
 ORDER BY w.author_id, n.note, e.occurred_at DESC;
