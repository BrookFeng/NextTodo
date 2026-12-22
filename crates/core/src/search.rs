//! What a search finds (docs/design.md#搜索). A twin of apps/web/src/domain/search.ts, which finds Chinese by its
//! pinyin too; both are checked against fixtures/search.json.

use crate::model::{Attachment, Tag, Task};
use crate::tags::take_tags;

/// What a search looks for: tasks with each of the tags written in it as `#早上`, and each of its words in the title,
/// the description or the name of an attachment, any case.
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
        let has = |s: &str, word: &str| s.to_lowercase().contains(word);
        self.tags.iter().all(|g| t.tags.contains(g))
            && self
                .words
                .iter()
                .all(|w| has(t.title.as_str(), w) || has(t.description.as_str(), w) || attachments.iter().any(|a| has(a.name.as_str(), w)))
    }

    /// Whether attachment `a`'s name has one of the words looked for.
    pub fn names(&self, a: &Attachment) -> bool {
        let name = a.name.as_str().to_lowercase();
        self.words.iter().any(|w| name.contains(w))
    }
}
