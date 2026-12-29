//! What the app can't start without on Windows. It has nothing of its own to show yet, so what is wrong is told in a message box
//! of the system's (docs/desktop.md#打不开时).

use std::error::Error;
use std::path::Path;
use std::process::Command;
use std::time::Duration;

use nexttodo_core::model::Language;
use nexttodo_core::{i18n, tr};
use windows::Win32::Globalization::GetUserDefaultUILanguage;
use windows::Win32::UI::HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext};
use windows::Win32::UI::WindowsAndMessaging::{
    IDOK, MB_ICONINFORMATION, MB_OK, MB_OKCANCEL, MB_SETFOREGROUND, MESSAGEBOX_STYLE, MessageBoxW,
};
use windows::core::{HSTRING, h};

use crate::{dirs, updates};

/// Microsoft's installer of WebView2, which downloads the rest: the one the app's own runs (windows/installer.nsi).
const WEBVIEW2: &str = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";

/// Whether the app can go on starting; if not, the user has been told why.
pub fn ready() -> bool {
    i18n::speak(system());
    dirs::beside().is_none_or(keeps) && draws()
}

/// Whether the portable app can keep its data in `dir`, beside it.
fn keeps(dir: &Path) -> bool {
    if temporary(dir) {
        say(&tr!("请先解压再打开：将压缩包中的 NextTodo 文件夹解压到 U 盘或电脑上，再打开其中的 NextTodo。"), MB_OK);
        return false;
    }
    let file = dir.join("writable");
    let kept = std::fs::create_dir_all(dir).and_then(|()| std::fs::write(&file, "")).and_then(|()| std::fs::remove_file(&file));
    if let Err(e) = &kept {
        tracing::warn!("nothing can be kept beside the program: {e}");
        say(&tr!("无法在此处保存数据。请将整个 NextTodo 文件夹移到可以写入的位置，如 U 盘或“文档”，再打开。"), MB_OK);
    }
    kept.is_ok()
}

/// Whether the program is in the folder for temporary files: opened inside the archive, it is taken out there, alone or for as
/// long as it runs, and what it kept there would go with it.
fn temporary(dir: &Path) -> bool {
    let here = dir.parent().and_then(|here| here.canonicalize().ok());
    here.zip(std::env::temp_dir().canonicalize().ok()).is_some_and(|(here, temp)| here.starts_with(temp))
}

/// Whether WebView2, which draws the pages, is on the computer; if not, it can be installed now. The app's installer sees to it,
/// the portable app comes without one, and Windows 10 doesn't always have it.
fn draws() -> bool {
    let there = || tauri::webview_version().is_ok();
    if there() {
        return true;
    }
    let ask = tr!("这台电脑未安装 WebView2，NextTodo 需要用它显示界面。点按“确定”从微软下载并安装，完成后将自动打开 NextTodo。");
    if !say(&ask, MB_OKCANCEL) {
        return false;
    }
    if let Err(e) = install(there) {
        tracing::warn!("WebView2 not installed: {e}");
    }
    if !there() {
        say(&tr!("未能安装 WebView2，请检查网络后重试。"), MB_OK);
    }
    there()
}

/// Has Microsoft's installer install WebView2, in a window of its own that shows how far it has come, until it is `there`: that
/// window stays then, for the user to close.
fn install(there: impl Fn() -> bool) -> Result<(), Box<dyn Error>> {
    let bytes = tauri::async_runtime::block_on(updates::get(WEBVIEW2)).map_err(|e| format!("{e:?}"))?;
    let file = std::env::temp_dir().join("MicrosoftEdgeWebview2Setup.exe");
    std::fs::write(&file, bytes)?;
    let mut installer = Command::new(&file).arg("/install").spawn()?;
    while !there() {
        if let Some(status) = installer.try_wait()? {
            return Err(status.to_string().into());
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    Ok(())
}

/// The language the system is in, as long as the app's own isn't known: the pages choose as it does (docs/design/languages.md#用哪种).
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; this one takes nothing and returns a number")]
fn system() -> Language {
    // SAFETY: no arguments; it returns a value.
    let id = unsafe { GetUserDefaultUILanguage() };
    // The lower ten bits are the language, without where it is spoken: 4 is Chinese.
    if id & 0x3ff == 4 { Language::Zh } else { Language::En }
}

/// Shows `text` with `buttons`; whether 确定 was pressed.
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; these take a constant, two strings and flags")]
fn say(text: &str, buttons: MESSAGEBOX_STYLE) -> bool {
    // Sharp on a screen that is scaled: tao asks for this too, but later, as it makes the first window. Fails when asked again.
    // SAFETY: it takes one of its own constants.
    let _ = unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    // SAFETY: both strings outlive the call, which returns once the box is closed.
    let pressed = unsafe { MessageBoxW(None, &HSTRING::from(text), h!("NextTodo"), buttons | MB_ICONINFORMATION | MB_SETFOREGROUND) };
    pressed == IDOK
}
