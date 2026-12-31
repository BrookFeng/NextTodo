//! Plugins turned on, installed and removed.

use nexttodo_core::model::{BuiltIn, Enabled, EnabledKind, FileId, PluginId};
use nexttodo_core::ops::Op;
use nexttodo_core::tr;
use rusqlite::Connection;
use uuid::Uuid;

use super::account::device_named;
use super::{Write, WriteCx};
use crate::error::ApiError;
use crate::plugins::{CheckedPackage, before_installed};
use crate::store;
use crate::tools::args::{AutoUpdateArgs, EnableArgs, OnArg, PluginAiArgs, RollbackArgs, ScopeArgs, UninstallArgs};
use crate::tools::find_folder;

/// Turns a plugin on where the user said: on devices of one kind or all, none, or those named.
pub fn enable(w: &WriteCx, a: EnableArgs) -> Result<Write, ApiError> {
    Ok(vec![Op::PluginEnable { plugin: plugin_named(w.c, w.user, &a.plugin)?, on: enabled(w, a.on)? }].into())
}

/// Has the daily check put newer versions of a plugin from GitHub in place by itself, or leave each to the user.
pub fn auto_update(w: &WriteCx, a: AutoUpdateArgs) -> Result<Write, ApiError> {
    Ok(vec![Op::PluginAutoUpdate { plugin: plugin_named(w.c, w.user, &a.plugin)?, on: a.on }].into())
}

/// How the app's AI has a plugin do things for the user.
pub fn plugin_ai(w: &WriteCx, a: PluginAiArgs) -> Result<Write, ApiError> {
    Ok(vec![Op::PluginAi { plugin: plugin_named(w.c, w.user, &a.plugin)?, ai: a.ai }].into())
}

/// Lets a plugin read and change the folders the user named alone, beyond its own; or all.
pub fn scope(w: &WriteCx, a: ScopeArgs) -> Result<Write, ApiError> {
    let folders = a
        .folders
        .map(|paths| {
            paths
                .iter()
                .map(|p| {
                    find_folder(w.board, p)?
                        .ok_or_else(|| ApiError::invalid(tr!("根目录不是文件夹，不给 folders 即为所有事项"), Some("folders".into())))
                })
                .collect::<Result<Vec<_>, _>>()
        })
        .transpose()?;
    Ok(vec![Op::PluginScope { plugin: plugin_named(w.c, w.user, &a.plugin)?, folders }].into())
}

/// Installs the plugin `checked` is a package of, or updates the one installed.
pub fn install(w: &WriteCx, checked: &CheckedPackage, on: Option<OnArg>) -> Result<Write, ApiError> {
    // As it is now: through a drive, another device may have changed it since the package was checked.
    if checked.release.is_some() && before_installed(w.c, w.user, &checked.plugin, &checked.manifest.version)? {
        let m = tr!("最新的版本 {{version}} 比已安装的旧，不更新", version = checked.manifest.version.as_str());
        return Err(ApiError::invalid(m, Some("repo".into())));
    }
    let on = on.map(|on| enabled(w, on)).transpose()?;
    let CheckedPackage { plugin, manifest, file, size, .. } = checked.clone();
    Ok(vec![Op::PluginInstall { plugin, manifest: Box::new(manifest), file, size, on }].into())
}

/// Puts the plugin's version before the last update back, its data started anew.
pub fn rollback(w: &WriteCx, a: RollbackArgs) -> Result<Write, ApiError> {
    Ok(vec![Op::PluginRollback { plugin: plugin_named(w.c, w.user, &a.plugin)?, generation: FileId(Uuid::now_v7()) }].into())
}

pub fn uninstall(w: &WriteCx, a: UninstallArgs) -> Result<Write, ApiError> {
    Ok(vec![Op::PluginRemove { plugin: plugin_or_kept(w.c, w.user, &a.plugin)?, keep_data: a.keep_data.unwrap_or(false) }].into())
}

/// The plugin with ID or name `name`, as `plugin_named` finds it; or by its ID one removed, its data kept.
fn plugin_or_kept(c: &Connection, user: &str, name: &str) -> Result<PluginId, ApiError> {
    plugin_named(c, user, name).or_else(|e| match PluginId::try_from(name.to_owned()) {
        Ok(id) if store::has_plugin_data(c, user, &id)? => Ok(id),
        _ => Err(e),
    })
}

/// The plugin with ID or name `name`: a built-in or one installed.
pub(crate) fn plugin_named(c: &Connection, user: &str, name: &str) -> Result<PluginId, ApiError> {
    if let Some(&b) = BuiltIn::ALL.iter().find(|b| b.as_str() == name || b.name() == name) {
        return Ok(b.into());
    }
    let installed = store::plugins(c, user)?;
    let named: Vec<_> =
        installed.into_iter().filter(|p| p.id.as_str() == name || p.package.as_ref().is_some_and(|k| k.manifest.name.says(name))).collect();
    match <[_; 1]>::try_from(named) {
        Ok([p]) => Ok(p.id),
        Err(named) if named.is_empty() => Err(ApiError::not_found(tr!("不存在名为“{{plugin}}”的插件，见 plugins", plugin = name))),
        Err(_) => Err(ApiError::invalid(tr!("有多个插件均名为“{{plugin}}”，请使用 ID，见 plugins", plugin = name), Some("plugin".into()))),
    }
}

/// Where the user said to turn a plugin on: on devices of one kind or all, none, or those named.
fn enabled(w: &WriteCx, on: OnArg) -> Result<Enabled, ApiError> {
    let names = match on {
        OnArg::One(s) => match EnabledKind::ALL.iter().find(|k| k.as_str() == s) {
            Some(&k) => return Ok(Enabled::Kind(k)),
            None => vec![s],
        },
        OnArg::Some(names) => names,
    };
    let devices = store::devices(w.c, w.user)?;
    let ids = names.iter().map(|n| device_named(&devices, n, "on")).collect::<Result<Vec<_>, _>>()?;
    Enabled::devices(ids).map_err(|e| ApiError::invalid(e, Some("on".into())))
}
