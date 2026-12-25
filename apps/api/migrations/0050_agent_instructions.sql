-- The owner's own instructions for an agent, on top of the built-in ones. Each saved
-- text is a version in agent_versions (made in 0001, unused until now); the agent
-- works with agents.current_version_id, and NULL means none.

-- The Town picks the model per step (see routes/gateway.ts), so a version doesn't name one.
ALTER TABLE agent_versions ALTER COLUMN model DROP NOT NULL, ALTER COLUMN provider DROP NOT NULL;
ALTER TABLE agent_versions ADD CHECK (length(system_instructions) BETWEEN 1 AND 2000);
-- A version is never rewritten, or its results would describe another text.
REVOKE UPDATE ON agent_versions FROM rowjow_app;

-- Which version a task's first report was written with; NULL = without instructions.
CREATE TABLE agent_version_uses (
  task_id    uuid NOT NULL REFERENCES tasks(id),
  agent_id   uuid NOT NULL REFERENCES agents(id),
  version_id uuid REFERENCES agent_versions(id),
  used_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, agent_id)
);
CREATE INDEX agent_version_uses_agent ON agent_version_uses (agent_id);

GRANT SELECT, INSERT, UPDATE ON agent_version_uses TO rowjow_app;
