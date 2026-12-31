-- What a plugin's badge says of other times of a repeating task; what a card says later on, and the tasks it is of
-- (docs/design/plugins/runtime.md#卡片).
ALTER TABLE plugin_badges ADD COLUMN times TEXT CHECK (times IS NULL OR json_valid(times));
ALTER TABLE plugin_cards ADD COLUMN later TEXT CHECK (later IS NULL OR json_valid(later));
ALTER TABLE plugin_cards ADD COLUMN tasks TEXT CHECK (tasks IS NULL OR json_valid(tasks));
