//! What a search finds (docs/design.md#搜索). A twin of apps/web/src/domain/search.ts, which finds Chinese by its
//! pinyin too; both are checked against fixtures/search.json.

use crate::model::{Attachment, Folder, Tag, Task};
use crate::tags::take_tags;

/// What a search looks for: tasks with each of the tags written in it as `#早上`, and each of its words in the title,
/// the description or the name of an attachment, any case; and folders with each word in the name or the description.
pub struct Query {
    tags: Vec<Tag>,
    words: Vec<String>,
}

impl Query {
    pub fn new(query: &str) -> Query {
        let (text, tags) = take_tags(query);
        Query { tags, words: text.to_lowercase().split_whitespace().map(str::to_owned).collect() }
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

/// Whether `s` has `word`, in lower case, in it, any case.
fn has(s: &str, word: &str) -> bool {
    s.to_lowercase().contains(word)
}
