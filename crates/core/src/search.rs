//! What a search finds (docs/design.md#搜索). A twin of apps/web/src/domain/search.ts, which finds Chinese by its
//! pinyin too; both are checked against fixtures/search.json.

use crate::model::{Attachment, Folder, Tag, Task};
use crate::tags::take_tags;

/// What a search looks for: tasks with each of the tags written in it as `#早上`, and each of its words in the title,
/// the description or the name of an attachment, any case; and folders with each word in the name or the description.
/// One that is a task's number finds that task too, before the others.
pub struct Query {
    tags: Vec<Tag>,
    words: Vec<String>,
    /// As tasks are labelled: `#42`, or `@alice#42`.
    number: Option<String>,
}

impl Query {
    pub fn new(query: &str) -> Query {
        let (text, tags) = take_tags(query);
        let number = task_ref(query).map(|(user, n)| user.map_or(format!("#{n}"), |u| format!("@{u}#{n}").to_lowercase()));
        Query { tags, words: text.to_lowercase().split_whitespace().map(str::to_owned).collect(), number }
    }

    /// Whether the task labelled `label`, `#42` or `@alice#42`, has the number looked for: 0 for the very one, 1 for
    /// another's by that number, whose it is not having been said.
    pub fn numbers(&self, label: &str) -> Option<u8> {
        let number = self.number.as_ref()?;
        if label.to_lowercase() == *number {
            return Some(0);
        }
        (number.starts_with('#') && label.ends_with(number)).then_some(1)
    }

    pub fn is_empty(&self) -> bool {
        self.tags.is_empty() && self.words.is_empty()
    }

    /// Whether task `t`, with its `attachments`, is found.
    pub fn finds(&self, t: &Task, attachments: &[&Attachment]) -> bool {
        self.tags.iter().all(|g| t.tags.contains(g))
            && self
                .words
                .iter()
                .all(|w| has(t.title.as_str(), w) || has(t.description.as_str(), w) || attachments.iter().any(|a| has(a.name.as_str(), w)))
    }

    /// Whether attachment `a` is found by itself, its name having each of the words. It has no tags.
    pub fn finds_attachment(&self, a: &Attachment) -> bool {
        self.tags.is_empty() && self.words.iter().all(|w| has(a.name.as_str(), w))
    }

    /// Whether attachment `a`'s name has one of the words looked for.
    pub fn names(&self, a: &Attachment) -> bool {
        self.words.iter().any(|w| has(a.name.as_str(), w))
    }

    /// Those of `folders` that are found, by the name alone first. Folders have no tags.
    pub fn folders<'a>(&self, folders: impl Iterator<Item = &'a Folder>) -> Vec<&'a Folder> {
        if !self.tags.is_empty() {
            return Vec::new();
        }
        let named = |f: &Folder, w: &String| has(f.name.as_str(), w);
        let (mut found, described): (Vec<_>, Vec<_>) = folders
            .filter(|f| self.words.iter().all(|w| named(f, w) || has(f.description.as_str(), w)))
            .partition(|f| self.words.iter().all(|w| named(f, w)));
        found.extend(described);
        found
    }
}

/// A task number written as text: `"42"` or `"#42"`, or `"@alice#42"` with whose it is.
pub fn task_ref(s: &str) -> Option<(Option<&str>, i64)> {
    let s = s.trim();
    let (user, number) = match s.strip_prefix('@') {
        Some(rest) => rest.split_once('#').map(|(user, n)| (Some(user.trim()), n))?,
        None => (None, s.strip_prefix('#').unwrap_or(s)),
    };
    Some((user, number.trim().parse().ok()?))
}

/// Whether `s` has `word`, in lower case, in it, any case.
fn has(s: &str, word: &str) -> bool {
    s.to_lowercase().contains(word)
}
