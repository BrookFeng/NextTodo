-- Where each user put tasks by hand in 接下来 among the tasks due at once with them (docs/design.md#排序), theirs alone.
-- It goes with its task, and stays while the task is done, for it to be back in its place once reopened.
CREATE TABLE next_order (
    owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    sort_key TEXT NOT NULL,
    PRIMARY KEY (owner_id, task_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX next_order_task ON next_order (task_id);
