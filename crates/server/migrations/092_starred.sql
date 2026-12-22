-- A task marked important by a star (docs/design/tags.md#星标).
ALTER TABLE tasks ADD COLUMN starred INTEGER NOT NULL DEFAULT 0 CHECK (starred IN (0, 1));
