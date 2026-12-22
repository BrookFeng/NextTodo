-- AI jobs writing a report on some days of the recap (docs/ai.md#回顾总结): what they go over and, once ready, the
-- report in place of suggestions; and the calls to models they make. SQLite can't change a check, so the tables are
-- made again, the jobs' columns as they were and two more at the end; migrate() runs this with foreign keys off, or
-- dropping the old table would delete the attachments of the jobs.
CREATE TABLE ai_jobs_new (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    folder_id TEXT REFERENCES folders (id) ON DELETE CASCADE CHECK (folder_id IS NULL OR kind <> 'recap'),
    kind TEXT NOT NULL CHECK (kind IN ('organize', 'tidy', 'recap')),
    text TEXT NOT NULL,
    local_time TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('waiting', 'running', 'failed', 'ready')),
    error TEXT CHECK ((error IS NOT NULL) = (state = 'failed')),
    suggestions TEXT CHECK ((suggestions IS NOT NULL) = (state = 'ready') AND (kind <> 'recap' OR suggestions = '[]')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    run TEXT,
    reminders TEXT CHECK (reminders IS NULL OR json_valid(reminders)),
    day TEXT CHECK (day IS NULL OR kind = 'organize'),
    time TEXT CHECK (time IS NULL OR day IS NOT NULL),
    apply INTEGER NOT NULL DEFAULT 0 CHECK (apply IN (0, 1) AND (apply = 0 OR kind = 'tidy')),
    to_tidy INTEGER NOT NULL DEFAULT 0 CHECK (to_tidy IN (0, 1) AND (to_tidy = 0 OR (kind = 'organize' AND state = 'failed'))),
    recap TEXT CHECK ((recap IS NOT NULL) = (kind = 'recap') AND (recap IS NULL OR json_valid(recap))),
    report TEXT CHECK ((report IS NOT NULL) = (state = 'ready' AND kind = 'recap'))
) STRICT;
INSERT INTO ai_jobs_new (
    id, owner_id, folder_id, kind, text, local_time, state, error, suggestions, created_at, updated_at, run, reminders, day,
    time, apply, to_tidy
)
SELECT
    id, owner_id, folder_id, kind, text, local_time, state, error, suggestions, created_at, updated_at, run, reminders, day,
    time, apply, to_tidy
FROM ai_jobs;
DROP TABLE ai_jobs;
ALTER TABLE ai_jobs_new RENAME TO ai_jobs;
CREATE INDEX ai_jobs_folder ON ai_jobs (folder_id);
CREATE INDEX ai_jobs_owner ON ai_jobs (owner_id, state);
CREATE TABLE ai_usage_new (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('organize', 'tidy', 'recap', 'test', 'plugin')),
    plugin TEXT CHECK ((plugin IS NOT NULL) = (kind = 'plugin')),
    model TEXT NOT NULL,
    error TEXT,
    input_tokens INTEGER,
    cached_tokens INTEGER,
    output_tokens INTEGER,
    reasoning_tokens INTEGER,
    first_ms INTEGER,
    total_ms INTEGER NOT NULL
) STRICT;
INSERT INTO ai_usage_new SELECT * FROM ai_usage;
DROP TABLE ai_usage;
ALTER TABLE ai_usage_new RENAME TO ai_usage;
CREATE INDEX ai_usage_user ON ai_usage (user_id, at);
