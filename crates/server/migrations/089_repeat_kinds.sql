-- More ways to repeat (docs/design/repeat.md#重复): 单休, 休息日 and 大小周 by a region's days off as 每个法定工作日 is,
-- shifts of a cycle of days (轮班), and daily and weekly ones skipping days off (跳过放假). SQLite can't change a check,
-- so the table is made again, its columns as they were and three more at the end; migrate() runs this with foreign
-- keys off, or dropping the old table would delete what refers to it.
CREATE TABLE tasks_new (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    folder_id TEXT REFERENCES folders (id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    done_at INTEGER,
    due_date TEXT,
    due_time TEXT CHECK (due_time IS NULL OR due_date IS NOT NULL),
    sort_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    created_via TEXT,
    updated_via TEXT,
    repeat_every INTEGER CHECK (repeat_every IS NULL OR (repeat_every BETWEEN 1 AND 365 AND due_date IS NOT NULL AND done_at IS NULL)),
    repeat_unit TEXT CHECK ((repeat_unit IS NULL) = (repeat_every IS NULL) AND (repeat_unit IS NULL OR repeat_unit IN ('day', 'week', 'month'))),
    repeat_from TEXT CHECK ((repeat_from IS NULL) = (repeat_every IS NULL) AND (repeat_from IS NULL OR repeat_from IN ('due', 'done'))),
    repeat_days INTEGER CHECK (repeat_days IS NULL OR (repeat_unit IS 'week' AND repeat_days BETWEEN 1 AND 127)),
    completion_count INTEGER CHECK (completion_count IS NULL OR completion_count >= 1),
    last_completed TEXT CHECK ((last_completed IS NULL) = (completion_count IS NULL)),
    -- The days of the month, or of a shift's cycle.
    repeat_monthdays INTEGER CHECK (
        repeat_monthdays IS NULL OR ((repeat_unit IS 'month' OR repeat_cycle_from IS NOT NULL) AND repeat_monthdays BETWEEN 1 AND 2147483647)
    ),
    start_date TEXT CHECK (start_date IS NULL OR due_date IS NULL OR start_date <= due_date),
    created_by TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT '',
    start_time TEXT CHECK (
        start_time IS NULL
        OR (start_date IS NOT NULL AND (due_date IS NULL OR due_time IS NULL OR start_date < due_date OR start_time <= due_time))
    ),
    repeat_until TEXT CHECK (repeat_until IS NULL OR (repeat_every IS NOT NULL AND repeat_until >= due_date)),
    repeat_lunar INTEGER NOT NULL DEFAULT 0 CHECK (
        repeat_lunar IN (0, 1) AND (repeat_lunar = 0 OR (repeat_unit IS 'month' AND repeat_monthdays IS NOT NULL AND repeat_monthdays BETWEEN 1 AND 1073741823))
    ),
    reminders TEXT CHECK (reminders IS NULL OR json_valid(reminders)),
    due_after TEXT CHECK (due_after IS NULL OR json_valid(due_after)),
    unlocked_on TEXT CHECK (unlocked_on IS NULL OR due_after IS NOT NULL),
    dropped INTEGER NOT NULL DEFAULT 0 CHECK (dropped IN (0, 1) AND (dropped = 0 OR done_at IS NOT NULL)),
    -- Monday to Friday 每个法定工作日, Monday to Saturday 单休 or 大小周, the weekend 休息日.
    repeat_legal INTEGER NOT NULL DEFAULT 0 CHECK (
        repeat_legal IN (0, 1) AND (repeat_legal = 0 OR (repeat_every IS 1 AND repeat_unit IS 'week' AND repeat_days IN (31, 63, 96)))
    ),
    start_reminders TEXT CHECK (start_reminders IS NULL OR (start_date IS NOT NULL AND json_valid(start_reminders))),
    remind_at TEXT CHECK (remind_at IS NULL OR json_valid(remind_at)),
    repeat_moved_from TEXT CHECK (repeat_moved_from IS NULL OR repeat_from IS 'due'),
    tags TEXT CHECK (tags IS NULL OR json_valid(tags)),
    repeat_region TEXT CHECK (repeat_region IS NULL OR repeat_legal = 1 OR repeat_skip_holidays = 1),
    paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1) AND (paused = 0 OR (repeat_every IS NOT NULL AND done_at IS NULL))),
    due_from_date TEXT CHECK (
        due_from_date IS NULL OR (due_date IS NOT NULL AND (due_from_date < due_date OR (due_from_date = due_date AND due_time IS NOT NULL)))
    ),
    due_from_time TEXT CHECK (
        (due_from_date IS NULL AND due_from_time IS NULL)
        OR (due_from_date IS NOT NULL AND (due_from_time IS NULL) = (due_time IS NULL) AND (due_from_date < due_date OR due_from_time < due_time))
    ),
    due_from_reminders TEXT CHECK (
        due_from_reminders IS NULL OR (due_from_date IS NOT NULL AND json_valid(due_from_reminders))
    ),
    -- 大小周: the Monday of a week with Saturday worked.
    repeat_big_week TEXT CHECK (repeat_big_week IS NULL OR (repeat_legal = 1 AND repeat_days IS 63)),
    -- 轮班: the first day of its first cycle of 2–31 days, on the days of it in repeat_monthdays.
    repeat_cycle_from TEXT CHECK (
        repeat_cycle_from IS NULL
        OR (repeat_unit IS 'day' AND repeat_every BETWEEN 2 AND 31 AND repeat_monthdays < (1 << repeat_every) AND repeat_lunar = 0)
    ),
    -- 跳过放假, of the region in repeat_region.
    repeat_skip_holidays INTEGER NOT NULL DEFAULT 0 CHECK (
        repeat_skip_holidays IN (0, 1)
        AND (repeat_skip_holidays = 0 OR (repeat_unit IN ('day', 'week') AND repeat_legal = 0 AND repeat_cycle_from IS NULL))
    ),
    UNIQUE (owner_id, number)
) STRICT;
INSERT INTO tasks_new (
    id, owner_id, number, folder_id, title, description, done_at, due_date, due_time, sort_key, created_at, updated_at,
    created_via, updated_via, repeat_every, repeat_unit, repeat_from, repeat_days, completion_count, last_completed,
    repeat_monthdays, start_date, created_by, updated_by, start_time, repeat_until, repeat_lunar, reminders, due_after,
    unlocked_on, dropped, repeat_legal, start_reminders, remind_at, repeat_moved_from, tags, repeat_region, paused,
    due_from_date, due_from_time, due_from_reminders
)
SELECT
    id, owner_id, number, folder_id, title, description, done_at, due_date, due_time, sort_key, created_at, updated_at,
    created_via, updated_via, repeat_every, repeat_unit, repeat_from, repeat_days, completion_count, last_completed,
    repeat_monthdays, start_date, created_by, updated_by, start_time, repeat_until, repeat_lunar, reminders, due_after,
    unlocked_on, dropped, repeat_legal, start_reminders, remind_at, repeat_moved_from, tags, repeat_region, paused,
    due_from_date, due_from_time, due_from_reminders
FROM tasks;
DROP TABLE tasks;
ALTER TABLE tasks_new RENAME TO tasks;
CREATE INDEX tasks_folder ON tasks (owner_id, folder_id, sort_key);
