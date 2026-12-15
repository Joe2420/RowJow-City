-- Per-task allowance (TASK_MAX_CALLS / TASK_MAX_USD): the gateway counts a task's calls and spend
-- before every model call, search and fetch, so these lookups must stay cheap as the logs grow.
CREATE INDEX IF NOT EXISTS audit_events_target ON audit_events (target_type, target_id, occurred_at);
CREATE INDEX IF NOT EXISTS cost_entries_task ON cost_entries (task_id, occurred_at) WHERE task_id IS NOT NULL;
