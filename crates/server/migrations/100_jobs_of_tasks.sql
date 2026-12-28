-- AI jobs tidying some tasks alone (docs/ai.md#ai-修改), `tasks` their ids. And without `to_tidy`: organizing leaves nothing to
-- tidying any more (docs/ai.md#添加); a job left so stays failed, to be asked again as any other. The table is made again, as it
-- was but for those; migrate() runs this with foreign keys off, or dropping the old table would delete the attachments of the
-- jobs.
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
    from_time TEXT CHECK (from_time IS NULL OR (time IS NOT NULL AND from_time < time)),
    apply INTEGER NOT NULL DEFAULT 0 CHECK (apply IN (0, 1) AND (apply = 0 OR kind = 'tidy')),
    tasks TEXT CHECK (tasks IS NULL OR (kind = 'tidy' AND json_valid(tasks))),
    recap TEXT CHECK ((recap IS NOT NULL) = (kind = 'recap') AND (recap IS NULL OR json_valid(recap))),
    report TEXT CHECK ((report IS NOT NULL) = (state = 'ready' AND kind = 'recap')),
    plugins TEXT CHECK (plugins IS NULL OR (kind <> 'recap' AND state IN ('ready', 'running') AND json_valid(plugins)))
) STRICT;
INSERT INTO ai_jobs_new (
    id, owner_id, folder_id, kind, text, local_time, state, error, suggestions, created_at, updated_at, run, reminders, day,
    time, from_time, apply, recap, report, plugins
)
SELECT
    id, owner_id, folder_id, kind, text, local_time, state, error, suggestions, created_at, updated_at, run, reminders, day,
    time, from_time, apply, recap, report, plugins
FROM ai_jobs;
DROP TABLE ai_jobs;
ALTER TABLE ai_jobs_new RENAME TO ai_jobs;
CREATE INDEX ai_jobs_folder ON ai_jobs (folder_id);
CREATE INDEX ai_jobs_owner ON ai_jobs (owner_id, state);
