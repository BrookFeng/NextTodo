-- What of an AI job is for plugins to do (docs/ai.md#用插件的功能), kept while the user hasn't had it done; and how the
-- app's AI has each plugin do things: shown first, at once or never.
ALTER TABLE ai_jobs ADD COLUMN plugins TEXT CHECK (plugins IS NULL OR (kind <> 'recap' AND state IN ('ready', 'running') AND json_valid(plugins)));
ALTER TABLE plugins ADD COLUMN ai TEXT NOT NULL DEFAULT 'confirm' CHECK (ai IN ('confirm', 'run', 'off'));

-- The calls of jobs this device has had done, until their round (`ai_jobs.run`) is over: each with the run of the plugin's action it
-- is (`plugin_runs`), and how it ended; till it has, as it would be, cut short now, with the changes it was seen to make.
CREATE TABLE ai_calls (
    run TEXT PRIMARY KEY,
    round TEXT NOT NULL,
    call TEXT NOT NULL,
    ended TEXT NOT NULL CHECK (json_valid(ended))
) STRICT;
