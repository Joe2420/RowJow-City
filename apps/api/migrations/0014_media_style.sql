-- Video and Media: a more modern look (joe, 14 Dec 2026: "not very modern and
-- catchy") and a researched style guide the Producer follows.

ALTER TABLE task_media_renders ADD COLUMN theme text NOT NULL DEFAULT 'night'
  CHECK (theme ~ '^[a-z]{2,20}$');

-- Which approved report the Producer uses as its style guide. The newest row
-- wins; rows are never changed or removed, so the history stays visible.
CREATE TABLE media_style_guides (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id     uuid NOT NULL REFERENCES tasks(id),
  set_by      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER media_style_guides_no_update BEFORE UPDATE OR DELETE ON media_style_guides
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

GRANT SELECT, INSERT ON media_style_guides TO rowjow_app;
