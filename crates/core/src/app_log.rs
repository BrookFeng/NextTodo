//! What the desktop app's pages give its log (docs/desktop.md#日志): kinds, numbers and switches, and code's
//! places by the names the build gave its files, so that nothing a user wrote or that tells who they are can
//! be in it. The file is sent to others.

use std::fmt;

use serde::Deserialize;
use ts_rs::TS;

use crate::model::Theme;

#[derive(Debug, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum PageLog {
    /// How the app looks, as the main window loads and as that changes.
    Look { theme: Theme, plugin_theme: bool, dark: bool, glass: Option<LoggedGlass> },
    /// A failure nothing on its way handled, and where in the app's code, innermost first.
    Failed { error: FailureKind, at: Vec<CodeAt> },
    /// A task held the page up this long at once.
    Busy { ms: u32 },
    /// Sync connected, after `tries` failures since it last was (losing it the first), `offline_s` seconds
    /// without; as the page started, `tries` 0 and the seconds it took.
    Online { tries: u32, offline_s: u32 },
    /// Sync couldn't connect or lost its connection: the server not reached (`None`), or the connection closed
    /// with `code`.
    Offline { code: Option<u16> },
    /// Of the fonts a phone draws apps' text in, as the app listed them (docs/android.md#跟随系统的字体), what the page
    /// did about the `nth`.
    Font { nth: u8, is: ChosenFont },
}

/// A font the phone draws apps' text in, to the page.
#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum ChosenFont {
    /// What it draws its text in by itself.
    Same,
    /// Taken up, to be read as text comes to need it.
    Given,
    Loaded,
    Failed,
}

/// The glass theme's look (docs/ui/themes.md#玻璃): what is behind it, and how much it blurs it in percent.
#[derive(Debug, Deserialize, TS)]
#[ts(export)]
pub struct LoggedGlass {
    pub backdrop: Backdrop,
    pub blur: u8,
}

/// What is behind the glass: a gradient of the accent, a picture, or in the desktop app the desktop.
#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum Backdrop {
    Gradient,
    Picture,
    Desktop,
}

/// The kind of what was thrown: its name for the errors the platform has, not its message.
#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum FailureKind {
    Type,
    Range,
    Reference,
    Syntax,
    /// Storage full.
    Quota,
    /// Another `DOMException`.
    Dom,
    /// A request the server refused or that failed.
    Api,
    /// Another `Error`.
    Other,
    /// Something thrown that is no `Error`.
    NotError,
}

/// A place in the app's code: a file of the build, its line and column.
#[derive(Debug, Deserialize, TS)]
#[ts(export)]
pub struct CodeAt {
    pub file: BuiltFile,
    pub line: u32,
    pub column: u32,
}

/// A file's name as the build makes them, `index-C2a9x.js`; any other, `None`: it could be anything, as a
/// development server's paths.
#[derive(Debug, Deserialize, TS)]
#[serde(from = "String")]
#[ts(type = "string")]
pub struct BuiltFile(Option<String>);

impl From<String> for BuiltFile {
    fn from(name: String) -> Self {
        let built = name.strip_suffix(".js").is_some_and(|stem| {
            (1..=64).contains(&stem.len()) && stem.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        });
        Self(built.then_some(name))
    }
}

impl fmt::Display for BuiltFile {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.0.as_deref().unwrap_or("elsewhere"))
    }
}

impl fmt::Display for CodeAt {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}:{}:{}", self.file, self.line, self.column)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_built_names_are_kept() {
        let named = |n: &str| BuiltFile::from(n.to_owned()).to_string();
        assert_eq!(named("index-C2a9x_Q.js"), "index-C2a9x_Q.js");
        for other in ["socket.ts", "/src/sync/socket.ts", "C:\\Users\\li\\a.js", "a b.js", ".js", "买菜.js"] {
            assert_eq!(named(other), "elsewhere", "{other}");
        }
    }
}
