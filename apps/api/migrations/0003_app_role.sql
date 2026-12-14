-- The Town API connects as rowjow_app, not as the database owner. The runner
-- creates the role (with the password from APP_DATABASE_URL) before this runs.
-- rowjow_app can never change or delete audit events, approvals' history or
-- the schema; the triggers in 0001 are a second line of defence.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO rowjow_app;

GRANT SELECT, INSERT ON audit_events TO rowjow_app;
GRANT SELECT, INSERT, UPDATE ON
  owners, owner_sessions, departments, agents, agent_versions, agent_tokens,
  permission_grants, projects, tasks, approval_requests, budgets, system_control, kill_switches
TO rowjow_app;
GRANT SELECT, INSERT ON cost_entries TO rowjow_app;
GRANT EXECUTE ON FUNCTION audit_verify() TO rowjow_app;
