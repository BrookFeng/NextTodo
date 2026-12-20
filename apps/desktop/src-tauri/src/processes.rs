//! What a window does as one of WebView2's processes ends or hangs (docs/desktop.md#窗口和图标), as WebView2 leaves
//! it to the app hosting it: else its page stays on an error page, or the window empty, the app running on.

use tauri::{Manager, Webview};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
    COREWEBVIEW2_PROCESS_FAILED_KIND_FRAME_RENDER_PROCESS_EXITED, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE, COREWEBVIEW2_PROCESS_FAILED_REASON, ICoreWebView2_2,
    ICoreWebView2ProcessFailedEventArgs2, ICoreWebView2ProcessFailedEventArgs3,
};
use webview2_com::ProcessFailedEventHandler;
use windows::core::Interface;

/// Watches the processes behind `webview`'s page, as it is made.
pub fn watch(webview: Webview) {
    let failed = webview.clone();
    let watched = webview.with_webview(move |w| {
        if let Err(e) = listen(&w, failed) {
            tracing::warn!("a page won't come back from WebView2 failing: {e}");
        }
    });
    if let Err(e) = watched {
        tracing::warn!("a page won't come back from WebView2 failing: {e}");
    }
}

#[expect(unsafe_code, reason = "webview2-com marks every COM call unsafe")]
fn listen(w: &tauri::webview::PlatformWebview, webview: Webview) -> windows::core::Result<()> {
    let handler = ProcessFailedEventHandler::create(Box::new(move |sender, args| {
        let Some(args) = args else { return Ok(()) };
        let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
        // SAFETY: the event's own arguments, on the web view's thread.
        unsafe { args.ProcessFailedKind(&mut kind)? };
        let (mut reason, mut code) = (COREWEBVIEW2_PROCESS_FAILED_REASON::default(), 0);
        // SAFETY: as above; the second version of the arguments is there since WebView2 92, only to say why.
        let said =
            unsafe { args.cast::<ICoreWebView2ProcessFailedEventArgs2>().and_then(|a| a.Reason(&mut reason).and(a.ExitCode(&mut code))) };
        // The file's name only: its folder may be the user's.
        let mut module = windows::core::PWSTR::null();
        // SAFETY: as above, since WebView2 104; the string is ours to free.
        let module = unsafe { args.cast::<ICoreWebView2ProcessFailedEventArgs3>().and_then(|a| a.FailureSourceModulePath(&mut module)) }
            .ok()
            .map(|()| webview2_com::take_pwstr(module))
            .and_then(|path| std::path::Path::new(&path).file_name().map(|n| n.to_string_lossy().into_owned()));
        // SAFETY: the web view the event is of, on its thread.
        let memory = sender.map(|v| unsafe { v.cast::<ICoreWebView2_2>().and_then(|v| v.Environment()) }.map(|e| crate::log::memory(&e)));
        tracing::error!(
            window = webview.label(),
            kind = kind.0,
            reason = reason.0,
            code,
            told = said.is_ok(),
            module,
            memory = memory.map(|m| m.unwrap_or_else(|e| format!("unread: {e}"))),
            "a WebView2 process failed"
        );
        match kind {
            // With it every page, which only the app started anew shows again.
            COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED => webview.app_handle().restart(),
            // The pages', all the windows' in one (`common` in lib.rs): each loads again, as on macOS. A plugin frame's
            // in a process of its own too, which WebView2 leaves on an error page.
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED
            | COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE
            | COREWEBVIEW2_PROCESS_FAILED_KIND_FRAME_RENDER_PROCESS_EXITED => {
                crate::safety::gone(webview.app_handle(), webview.label());
                if let Err(e) = webview.reload() {
                    tracing::warn!("reloading a page whose renderer failed: {e}");
                }
            }
            // The GPU's or a helper's, which WebView2 starts again itself.
            _ => {}
        }
        Ok(())
    }));
    let mut token = 0;
    // SAFETY: the window's own controller, alive while its webview is, on its thread.
    unsafe { w.controller().CoreWebView2()?.add_ProcessFailed(&handler, &mut token) }
}
