-- A plugin's badge may go at the end of a task's row or in a strip under it, and be drawn as the HTML it gives
-- (docs/design/plugins/runtime.md#事项上的内容). SQLite can't change a check, so the table is made again.
CREATE TABLE plugin_badges_new (
    owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    plugin_id TEXT NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    color TEXT NOT NULL,
    place TEXT CHECK (place IN ('title', 'end', 'below')),
    rank INTEGER,
    html TEXT,
    PRIMARY KEY (owner_id, plugin_id, task_id)
) STRICT, WITHOUT ROWID;
INSERT INTO plugin_badges_new SELECT owner_id, plugin_id, task_id, text, color, place, rank, NULL FROM plugin_badges;
DROP TABLE plugin_badges;
ALTER TABLE plugin_badges_new RENAME TO plugin_badges;
CREATE INDEX plugin_badges_task ON plugin_badges (task_id);
