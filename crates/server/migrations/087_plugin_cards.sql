-- Plugins' cards, for other plugins to show (docs/design/plugins/runtime.md#卡片), the user's: one for each plugin and
-- name.
CREATE TABLE plugin_cards (
    owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    plugin_id TEXT NOT NULL,
    name TEXT NOT NULL,
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    value TEXT,
    progress REAL,
    html TEXT,
    PRIMARY KEY (owner_id, plugin_id, name)
) STRICT, WITHOUT ROWID;
