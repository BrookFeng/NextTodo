//! The main window's three buttons on Windows, where it has no title bar of the system's (docs/desktop.md#窗口和图标): its page
//! draws them at the top right, in the theme's colours, and a window of its own over them takes what the pointer does. It says
//! which of a title bar's buttons each is, by which Windows 11 offers its snap layouts as the pointer rests on the middle one;
//! and they go on working while the page is stuck.

use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::{Emitter, WebviewWindow, Window};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{ClientToScreen, ScreenToClient};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi};
use windows::Win32::UI::Input::KeyboardAndMouse::{TME_LEAVE, TME_NONCLIENT, TRACKMOUSEEVENT, TrackMouseEvent};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, EnableMenuItem, GetClientRect, GetSystemMenu, HTCLOSE, HTMAXBUTTON, HTMINBUTTON, HWND_TOP, IDC_ARROW,
    IsZoomed, LoadCursorW, MF_BYCOMMAND, MF_ENABLED, MF_GRAYED, PostMessageW, RegisterClassW, SC_CLOSE, SC_MAXIMIZE, SC_MINIMIZE, SC_MOVE,
    SC_RESTORE, SC_SIZE, SM_CYFRAME, SWP_NOACTIVATE, SetWindowPos, TPM_RETURNCMD, TPM_RIGHTBUTTON, TrackPopupMenu, WINDOW_EX_STYLE,
    WM_NCHITTEST, WM_NCLBUTTONDBLCLK, WM_NCLBUTTONDOWN, WM_NCLBUTTONUP, WM_NCMOUSELEAVE, WM_NCMOUSEMOVE, WM_NCRBUTTONUP, WM_SYSCOMMAND,
    WNDCLASSW, WS_CHILD, WS_CLIPSIBLINGS, WS_VISIBLE,
};
use windows::core::w;

/// How large each is, as the system's: the page draws them so (styles/desktop.css).
const WIDTH: f64 = 46.0;
const HEIGHT: f64 = 32.0;

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Button {
    Minimize,
    Maximize,
    Close,
}

/// From the left, with what Windows calls the part of a window each is.
const ORDER: [(Button, u32); 3] = [(Button::Minimize, HTMINBUTTON), (Button::Maximize, HTMAXBUTTON), (Button::Close, HTCLOSE)];

/// How the page is to draw them: the one the pointer is `over`, or that is `pressed`, the middle one restoring a window that is
/// `maximized`.
#[derive(Clone, Copy, Default, PartialEq, Serialize)]
pub struct Look {
    over: Option<Button>,
    pressed: Option<Button>,
    maximized: bool,
}

struct Buttons {
    window: WebviewWindow,
    /// Theirs over the page: an `HWND`.
    over: isize,
    look: Mutex<Look>,
}

/// The main window's, which is there till the app quits.
static BUTTONS: OnceLock<Buttons> = OnceLock::new();

impl Buttons {
    /// Has the page draw them as `change` leaves them.
    fn draw(&self, change: impl FnOnce(&mut Look)) {
        let now = {
            let mut look = self.look.lock().unwrap();
            let was = *look;
            change(&mut look);
            if *look == was {
                return;
            }
            *look
        };
        if let Err(e) = self.window.emit("window-buttons", now) {
            tracing::warn!("window buttons not drawn: {e}");
        }
    }

    /// Whether the window is maximized: what its buttons and its menu can do goes by it.
    #[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; this one reads the app's own window")]
    fn maximized(&self) -> tauri::Result<bool> {
        // SAFETY: the main window, there till the app quits.
        Ok(unsafe { IsZoomed(self.window.hwnd()?) }.as_bool())
    }

    fn press(&self, button: Button) -> tauri::Result<()> {
        self.command(match button {
            Button::Minimize => SC_MINIMIZE,
            Button::Maximize if self.maximized()? => SC_RESTORE,
            Button::Maximize => SC_MAXIMIZE,
            Button::Close => SC_CLOSE,
        })
    }

    /// Does what the system's own title bar has a window do, which tao follows too.
    #[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; this one messages the app's own window")]
    fn command(&self, command: u32) -> tauri::Result<()> {
        // SAFETY: the main window, there till the app quits.
        unsafe { PostMessageW(Some(self.window.hwnd()?), WM_SYSCOMMAND, WPARAM(command as usize), LPARAM(0)) }
            .map_err(std::io::Error::from)?;
        Ok(())
    }

    /// The window's menu, at `x`, `y` on the screen, as a right click on a title bar brings it; till it is gone.
    #[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; these show the app's own window's menu")]
    fn menu(&self, x: i32, y: i32) -> tauri::Result<()> {
        let (window, maximized) = (self.window.hwnd()?, self.maximized()?);
        // SAFETY: the main window, there till the app quits, and the menu Windows keeps for it.
        let picked = unsafe {
            let menu = GetSystemMenu(window, false);
            for (command, can) in [(SC_RESTORE, maximized), (SC_MOVE, !maximized), (SC_SIZE, !maximized), (SC_MAXIMIZE, !maximized)] {
                // Whether it could before: of no use here.
                let _ = EnableMenuItem(menu, command, MF_BYCOMMAND | if can { MF_ENABLED } else { MF_GRAYED });
            }
            TrackPopupMenu(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON, x, y, None, window, None)
        };
        // Nothing, clicked away.
        if picked.0 == 0 { Ok(()) } else { self.command(picked.0 as u32) }
    }
}

/// Puts them on `window`, just made. On the main thread.
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; these make a window of the app's own")]
pub fn attach(window: &WebviewWindow) -> tauri::Result<()> {
    let parent = window.hwnd()?;
    let class = w!("NextTodoWindowButtons");
    // SAFETY: the class's procedure is `heard`, for as long as the app runs, and the parent lives as long.
    let over = unsafe {
        let module = GetModuleHandleW(None).map_err(std::io::Error::from)?.into();
        RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(heard),
            hInstance: module,
            hCursor: LoadCursorW(None, IDC_ARROW).map_err(std::io::Error::from)?,
            lpszClassName: class,
            ..Default::default()
        });
        CreateWindowExW(
            WINDOW_EX_STYLE(0),
            class,
            None,
            WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS,
            0,
            0,
            0,
            0,
            Some(parent),
            None,
            Some(module),
            None,
        )
        .map_err(std::io::Error::from)?
    };
    let buttons = Buttons { window: window.clone(), over: over.0 as isize, look: Mutex::default() };
    assert!(BUTTONS.set(buttons).is_ok(), "one main window");
    place(&window.as_ref().window())
}

/// Puts them at the top right of the main window, `window`, over its page, as it is now sized and scaled; unless it is maximized,
/// below the edge it is sized by.
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; these move a window of the app's own")]
pub fn place(window: &Window) -> tauri::Result<()> {
    let Some(buttons) = BUTTONS.get() else { return Ok(()) };
    let (size, scale, maximized) = (window.inner_size()?, window.scale_factor()?, window.is_maximized()?);
    let [width, height] = [WIDTH * ORDER.len() as f64, HEIGHT].map(|n| (n * scale).round() as i32);
    let (over, left) = (HWND(buttons.over as _), size.width as i32 - width);
    // SAFETY: the window made in `attach`, which goes with its parent only.
    unsafe {
        let edge = if maximized { 0 } else { GetSystemMetricsForDpi(SM_CYFRAME, GetDpiForWindow(over)) };
        SetWindowPos(over, Some(HWND_TOP), left, edge, width, height - edge, SWP_NOACTIVATE).map_err(std::io::Error::from)?;
    }
    buttons.draw(|look| look.maximized = maximized);
    Ok(())
}

/// Where on the screen a message about the pointer has it: low and high words, signed, as a screen may be left of the first or
/// above it.
fn point(lparam: LPARAM) -> POINT {
    POINT { x: i32::from(lparam.0 as i16), y: i32::from((lparam.0 >> 16) as i16) }
}

/// What the pointer does over them; and the window's menu, asked for beside them too (`window_menu`).
#[expect(unsafe_code, reason = "a window procedure, called by Windows with a message as the documentation has it")]
unsafe extern "system" fn heard(window: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let button = ORDER.iter().find(|(_, part)| *part as usize == wparam.0).map(|(button, _)| *button);
    match (message, BUTTONS.get()) {
        (WM_NCHITTEST, _) => {
            let mut at = point(lparam);
            let mut size = RECT::default();
            // SAFETY: the window Windows calls this for, and two of our own to write to.
            let read = unsafe { ScreenToClient(window, &mut at).as_bool() && GetClientRect(window, &mut size).is_ok() };
            let which = if read && size.right > 0 { at.x * ORDER.len() as i32 / size.right } else { 0 };
            return LRESULT(ORDER[which.clamp(0, ORDER.len() as i32 - 1) as usize].1 as isize);
        }
        (WM_NCMOUSEMOVE, Some(buttons)) => {
            buttons.draw(|look| {
                look.pressed = look.pressed.filter(|_| look.over == button);
                look.over = button;
            });
            let mut leaving = TRACKMOUSEEVENT {
                cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
                dwFlags: TME_LEAVE | TME_NONCLIENT,
                hwndTrack: window,
                dwHoverTime: 0,
            };
            // SAFETY: for the window Windows calls this for.
            if let Err(e) = unsafe { TrackMouseEvent(&mut leaving) } {
                tracing::warn!("the pointer leaving the window buttons will not be heard: {e}");
            }
        }
        (WM_NCMOUSELEAVE, Some(buttons)) => buttons.draw(|look| (look.over, look.pressed) = (None, None)),
        (WM_NCLBUTTONDOWN | WM_NCLBUTTONDBLCLK, Some(buttons)) => buttons.draw(|look| look.pressed = button),
        (WM_NCLBUTTONUP, Some(buttons)) => {
            let mut pressed = None;
            // The window goes from under the pointer, or it no longer rests on the same button.
            buttons.draw(|look| (pressed, look.over, look.pressed) = (look.pressed, None, None));
            if let Some(button) = button.filter(|_| pressed == button)
                && let Err(e) = buttons.press(button)
            {
                tracing::warn!("window button not pressed: {e}");
            }
        }
        (WM_NCRBUTTONUP, Some(buttons)) => {
            let at = point(lparam);
            if let Err(e) = buttons.menu(at.x, at.y) {
                tracing::warn!("window menu not shown: {e}");
            }
        }
        // SAFETY: what Windows calls this with.
        _ => return unsafe { DefWindowProcW(window, message, wparam, lparam) },
    }
    LRESULT(0)
}

/// How the page is to draw them, as it loads; from then on it is told by `window-buttons`.
#[tauri::command]
pub fn window_buttons() -> Look {
    BUTTONS.get().map(|b| *b.look.lock().unwrap()).unwrap_or_default()
}

/// Pressed in the page, by a screen reader say.
#[tauri::command]
pub fn press_window_button(button: Button) -> Result<(), String> {
    BUTTONS.get().map_or(Ok(()), |b| b.press(button)).map_err(|e| nexttodo_server::error::for_user(&nexttodo_core::tr!("操作窗口"), &e))
}

/// The window's menu, as a right click on a title bar brings it, or a finger held there, `x`, `y` into the page in the screen's
/// pixels. Shown by the window over the buttons, in its turn: the menu waits for the user, which a message of WebView2's, as this
/// comes in, can't.
#[tauri::command]
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; these ask and message windows of the app's own")]
pub fn window_menu(x: f64, y: f64) -> Result<(), String> {
    let Some(buttons) = BUTTONS.get() else { return Ok(()) };
    let mut at = POINT { x: x.round() as i32, y: y.round() as i32 };
    let asked = buttons.window.hwnd().and_then(|window| {
        // SAFETY: the main window, there till the app quits, one of our own to write to, and the window made in `attach`.
        unsafe {
            ClientToScreen(window, &mut at).ok().map_err(std::io::Error::from)?;
            let at = (at.x & 0xffff) as isize | ((at.y & 0xffff) as isize) << 16;
            PostMessageW(Some(HWND(buttons.over as _)), WM_NCRBUTTONUP, WPARAM(0), LPARAM(at)).map_err(std::io::Error::from)?;
        }
        Ok(())
    });
    asked.map_err(|e| nexttodo_server::error::for_user(&nexttodo_core::tr!("操作窗口"), &e))
}
