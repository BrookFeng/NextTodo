//! What goes on with the computer and the windows, for the log: the computer waking, its screens changing, a
//! page in sight held up and going on again; on Windows the memory every ten minutes, which grew slowly with
//! nothing done (todo #626).

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime};

#[cfg(windows)]
use tauri::Manager;
use tauri::{AppHandle, WebviewWindow};

const TICK: Duration = Duration::from_secs(5);
/// A page in sight beats every five seconds (app-log.ts): this long without, it is held up.
const STILL: Duration = Duration::from_secs(15);
/// The clock this far on between two ticks: the computer slept, or its clock was set.
const SLEPT: Duration = Duration::from_secs(60);
const SCREENS_EVERY: Duration = Duration::from_secs(30);
/// In looks at the screens: ten minutes.
#[cfg(windows)]
const MEMORY_EVERY: u32 = 20;

/// The pages in sight, by their window: their last beat, and whether they were logged held up since.
static BEATS: LazyLock<Mutex<HashMap<String, Beat>>> = LazyLock::new(Mutex::default);

struct Beat {
    at: Instant,
    held: bool,
}

/// The page of `window` runs, in sight; or it is out of sight now, where it is left alone.
#[tauri::command]
pub fn page_alive(window: WebviewWindow, seen: bool) {
    let mut beats = BEATS.lock().unwrap();
    if let Some(beat) = beats.get(window.label())
        && beat.held
    {
        tracing::info!(window = window.label(), held_s = beat.at.elapsed().as_secs(), "a page goes on");
    }
    if seen {
        beats.insert(window.label().to_owned(), Beat { at: Instant::now(), held: false });
    } else {
        beats.remove(window.label());
    }
}

/// The window `label` is gone, its page with it, which may not have said it is out of sight.
pub fn gone(label: &str) {
    BEATS.lock().unwrap().remove(label);
}

/// Two threads: the screens and the memory are asked of the main thread, which may be what holds the pages up,
/// and would hold up the watch on them too.
pub fn start(app: AppHandle) {
    std::thread::spawn(|| {
        let mut clock = SystemTime::now();
        loop {
            std::thread::sleep(TICK);
            let now = SystemTime::now();
            let gap = now.duration_since(clock).unwrap_or_default();
            clock = now;
            let mut beats = BEATS.lock().unwrap();
            if gap > SLEPT {
                tracing::info!(gap_s = gap.as_secs(), "the computer woke, or its clock was set");
                // Its pages slept too.
                beats.values_mut().for_each(|b| b.at = Instant::now());
            }
            for (window, beat) in beats.iter_mut().filter(|(_, b)| !b.held && b.at.elapsed() > STILL) {
                beat.held = true;
                tracing::warn!(window, "a page in sight held up");
            }
        }
    });
    std::thread::spawn(move || {
        let mut screens = super::system::screens(&app);
        let mut tick: u32 = 0;
        loop {
            std::thread::sleep(SCREENS_EVERY);
            tick = tick.wrapping_add(1);
            let now = super::system::screens(&app);
            if now != screens {
                tracing::info!(screens = now, "screens changed");
                screens = now;
            }
            #[cfg(windows)]
            if tick.is_multiple_of(MEMORY_EVERY)
                && let Some(main) = app.get_webview_window("main")
                && let Err(e) = main.with_webview(|w| tracing::info!(memory = super::memory(&w.environment()), "memory"))
            {
                tracing::warn!("memory not read: {e}");
            }
        }
    });
}
