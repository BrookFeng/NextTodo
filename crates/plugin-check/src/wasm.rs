//! What @nexttodo/plugin (packages/plugin) builds and checks packages by, run in Node.

use nexttodo_core::{i18n, tr};
use serde_json::{Value, json};
use wasm_bindgen::prelude::wasm_bindgen;

use super::Refused;

/// Package `zip` checked, said in `language` (`zh` or `en`): JSON `{manifest, warnings}`, or `{error}` when
/// it cannot be installed.
#[wasm_bindgen]
pub fn check(zip: &[u8], language: &str) -> String {
    said(language, || super::check(zip).map(|(manifest, warnings)| json!({ "manifest": manifest, "warnings": warnings })))
}

/// The files a package with `plugin_json` as its `plugin.json` has to have, said in `language`: JSON `{files}`, or
/// `{error}` when it cannot be installed.
#[wasm_bindgen]
pub fn files(plugin_json: &[u8], language: &str) -> String {
    said(language, || super::described(plugin_json).map(|manifest| json!({ "files": manifest.files().collect::<Vec<_>>() })))
}

fn said(language: &str, f: impl FnOnce() -> Result<Value, Refused>) -> String {
    if let Some(language) = i18n::language(language) {
        i18n::speak(language);
    }
    f().unwrap_or_else(|refused| {
        json!({ "error": match refused {
            Refused::Newer => tr!("这个插件要求更新版本的 @nexttodo/plugin，请先更新它"),
            Refused::Invalid(error) => error,
        } })
    })
    .to_string()
}
