//! Files put on tasks and taken off.

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use nexttodo_core::model::{AttachmentId, FileSize, MediaType};
use nexttodo_core::ops::Op;
use nexttodo_core::tr;
use uuid::Uuid;

use super::{Write, WriteCx};
use crate::error::ApiError;
use crate::store::{self, StoredFile};
use crate::tools::args::{AttachArgs, DetachArgs};
use crate::tools::find_task;

/// Saves the file, recorded as the user's upload, and attaches it: as `PUT /files/{id}` and
/// `attachment.add` do, in the change's transaction.
pub fn attach(w: &WriteCx, a: AttachArgs) -> Result<Write, ApiError> {
    let t = find_task(w.board, &a.task)?;
    let bytes = BASE64.decode(a.data.as_bytes()).map_err(|_| ApiError::invalid(tr!("data 不是有效的 base64"), Some("data".into())))?;
    let size = u32::try_from(bytes.len()).map_or(Err(tr!("文件不能超过 20 MB")), FileSize::try_from);
    let size = size.map_err(|m| ApiError::invalid(m, Some("data".into())))?;
    let media_type = match a.media_type {
        Some(t) => t,
        None => {
            let guessed = mime_guess::from_path(a.name.as_str()).first_raw().unwrap_or("application/octet-stream");
            MediaType::try_from(guessed.to_owned()).expect("mime_guess gives media types")
        }
    };
    let id = AttachmentId(Uuid::now_v7());
    // Rolled back with the rest when syncing through a drive: the change's commit records it.
    store::insert_file(w.c, id.first_file(), &StoredFile { owner: w.user.to_owned(), media_type: media_type.clone(), size }, w.now, false)?;
    // Left for the daily sweep when the change fails after this.
    w.files.write(id.first_file(), &bytes)?;
    Ok(vec![Op::AttachmentAdd { id, name: a.name, media_type, size, task_id: Some(t.id), job_id: None }].into())
}

pub fn detach(_: &WriteCx, a: DetachArgs) -> Result<Write, ApiError> {
    Ok(a.attachments.into_iter().map(|id| Op::AttachmentDelete { id }).collect::<Vec<_>>().into())
}
