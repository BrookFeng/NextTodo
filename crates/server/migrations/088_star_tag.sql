-- Every account has the tag ⭐ for the tasks the user marks important (docs/design/tags.md#星标), last among the
-- tags it keeps: not those with the tag already, kept or on the tasks they see, nor those keeping as many as they may.
UPDATE users
SET prefs = json_set(prefs, '$.tag_styles', json_insert(coalesce(json_extract(prefs, '$.tag_styles'), '[]'), '$[#]', json_object('name', '⭐')))
WHERE coalesce(json_array_length(prefs, '$.tag_styles'), 0) < 200
    AND NOT EXISTS (SELECT 1 FROM json_each(prefs, '$.tag_styles') WHERE value ->> '$.name' IN ('⭐', '⭐️'))
    AND NOT EXISTS (
        WITH RECURSIVE shared(id) AS (
            SELECT folder_id FROM members WHERE user_id = users.id UNION ALL SELECT f.id FROM folders f JOIN shared ON f.parent_id = shared.id
        )
        SELECT 1 FROM tasks, json_each(tasks.tags)
        WHERE (tasks.owner_id = users.id OR tasks.folder_id IN shared) AND json_each.value IN ('⭐', '⭐️')
    );
