//! Tags renamed and deleted, everywhere they are.

use nexttodo_core::model::{Filter, Tag, Task};

use crate::error::ApiError;
use crate::store;

use super::Cx;

impl Cx<'_> {
    /// Puts tag `to` in place of `tag` on the tasks the user sees, or with none takes it off: those
    /// where they can only view them keep it. The user's style for it follows, and so do their kept
    /// filters and the filters of the ways their reminders go out by when it is renamed: deleted, a
    /// filter keeps it, rather than show more than it did (docs/design/tags.md#颜色和日历标记).
    pub(super) fn retag_all(&mut self, tag: &Tag, to: Option<&Tag>) -> Result<(), ApiError> {
        if to == Some(tag) {
            return Ok(());
        }
        for (before, owner) in store::tagged_tasks(self.c, self.user, tag)? {
            if self.place(&owner, before.folder_id)?.edits(self.user) {
                let after = Task { tags: renamed(&before.tags, tag, to), ..before.clone() };
                self.update_task(before, &owner, after, None)?;
            }
        }
        let before = store::prefs(self.c, self.user)?;
        let mut p = before.clone();
        p.tag_styles = p.tag_styles.map(|s| s.renamed(tag, to));
        if let (Some(filters), Some(_)) = (&p.filters, to) {
            let kept: Vec<Filter> = (filters.get().iter())
                .map(|f| Filter { tags: renamed(&f.tags, tag, to), except_tags: renamed(&f.except_tags, tag, to), ..f.clone() })
                .collect();
            p.filters = Some(kept.try_into().expect("as many, each named once still"));
        }
        #[cfg(feature = "mail")]
        if to.is_some() {
            crate::channels::retag(self.c, self.user, |tags| renamed(tags, tag, to))?;
        }
        self.set_prefs(before, p)
    }
}

/// `tags` with `to` in place of `tag`, or without it, each once.
fn renamed(tags: &[Tag], tag: &Tag, to: Option<&Tag>) -> Vec<Tag> {
    let mut kept: Vec<Tag> = Vec::new();
    for t in tags.iter().filter_map(|t| if t == tag { to } else { Some(t) }) {
        if !kept.contains(t) {
            kept.push(t.clone());
        }
    }
    kept
}
