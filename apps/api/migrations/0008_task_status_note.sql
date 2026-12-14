-- Why a task is blocked, in plain words, so the owner can see it without the logs.
-- Set when a task moves to "blocked"; cleared on any other move.
ALTER TABLE tasks ADD COLUMN status_note text NOT NULL DEFAULT '' CHECK (length(status_note) <= 500);
