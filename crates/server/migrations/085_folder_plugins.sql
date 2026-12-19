-- What other plugins may do in a plugin's hidden folder, as it opened it to them
-- (docs/design/plugins/folders.md#开放给别的插件): nothing when null.
ALTER TABLE folders ADD COLUMN plugins TEXT CHECK (plugins IS NULL OR (access = 'hidden' AND plugins IN ('read', 'write')));
