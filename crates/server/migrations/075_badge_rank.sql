-- What a plugin's badge sorts by, the smallest first (docs/design/plugins.md#运行); last when null.
ALTER TABLE plugin_badges ADD COLUMN rank INTEGER;
