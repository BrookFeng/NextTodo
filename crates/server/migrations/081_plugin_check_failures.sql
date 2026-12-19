-- The plugins installed from GitHub whose last daily check for a newer version failed (plugins/updates.rs), and
-- why, as their pages show it: gone once one is checked, or no one has it any more.
CREATE TABLE plugin_check_failures (
    plugin_id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    reason TEXT NOT NULL
) STRICT;
