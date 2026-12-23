-- Whether `until` is a reminder the user asked for, once, rather than when the one at `at` comes again
-- (docs/design/dates.md#提醒).
ALTER TABLE reminder_handles ADD COLUMN asked INTEGER NOT NULL DEFAULT 0 CHECK (asked = 0 OR (asked = 1 AND until IS NOT NULL));
