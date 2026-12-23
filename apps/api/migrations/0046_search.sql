-- Search over everything the Town wrote down (master prompt, sections 13 and 14).
-- Only the start of a very long page is indexed: Postgres refuses a search
-- index entry over 1 MB, and that must never stop a page from being stored.
CREATE FUNCTION search_text(body text) RETURNS tsvector
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  RETURN to_tsvector('pg_catalog.english'::regconfig, left(coalesce(body, ''), 100000));

-- The two that grow large; the other lists stay small enough to read through.
CREATE INDEX task_reports_search ON task_reports USING gin (search_text(body_md));
CREATE INDEX task_sources_search ON task_sources USING gin (search_text(title || ' ' || content));
CREATE INDEX tasks_search ON tasks USING gin (search_text(title || ' ' || coalesce(purpose, '')));

GRANT EXECUTE ON FUNCTION search_text(text) TO rowjow_app;
