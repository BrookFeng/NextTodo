-- The start of a stretch of the day dragged out in the calendar, which `time` ends (docs/ai.md#提示词和结果).
ALTER TABLE ai_jobs ADD COLUMN from_time TEXT CHECK (from_time IS NULL OR (time IS NOT NULL AND from_time < time));
