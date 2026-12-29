//! What the computer is, for the line a run of the app starts with; and on Windows how much memory the app,
//! WebView2's processes and the system have.

use tauri::{AppHandle, Manager};

pub fn started(app: &AppHandle) {
    let mode = match crate::local::local_mode(app.clone()) {
        Ok(true) => "local",
        Ok(false) => "server",
        Err(_) => "unread",
    };
    let widgets = app.webview_windows().keys().filter(|l| crate::widget::is_widget(l)).count();
    #[cfg(windows)]
    let (memory, portable) = (Some(system_memory()), crate::portable::runs_from());
    #[cfg(not(windows))]
    let (memory, portable): (Option<String>, Option<&str>) = (None, None);
    tracing::info!(
        version = %app.package_info().version,
        build = if cfg!(debug_assertions) { "development" } else { "release" },
        portable,
        arch = std::env::consts::ARCH,
        os = os(),
        webview = tauri::webview_version().unwrap_or_else(|e| format!("unread: {e}")),
        mode,
        screens = screens(app),
        widgets,
        memory,
        "started"
    );
}

/// Each screen's size in pixels, scale and place.
pub fn screens(app: &AppHandle) -> String {
    match app.available_monitors() {
        Ok(screens) => screens
            .iter()
            .map(|s| format!("{}x{}@{} at {},{}", s.size().width, s.size().height, s.scale_factor(), s.position().x, s.position().y))
            .collect::<Vec<_>>()
            .join(", "),
        Err(e) => format!("unread: {e}"),
    }
}

/// The version and name of the release, as 26H2.
#[cfg(windows)]
fn os() -> String {
    let key = match windows_registry::LOCAL_MACHINE.open(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion") {
        Ok(key) => key,
        Err(e) => return format!("windows, unread: {e}"),
    };
    let build = key.get_string("CurrentBuildNumber").unwrap_or_default();
    let update = key.get_u32("UBR").map(|u| u.to_string()).unwrap_or_default();
    format!("windows build {build}.{update} {}", key.get_string("DisplayVersion").unwrap_or_default())
}

#[cfg(target_os = "macos")]
fn os() -> String {
    let version = std::process::Command::new("sw_vers").arg("-productVersion").output();
    format!("macos {}", version.map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned()).unwrap_or_default())
}

/// The distribution, kernel and desktop, and whether on Wayland or X11.
#[cfg(target_os = "linux")]
fn os() -> String {
    let release = std::fs::read_to_string("/etc/os-release").unwrap_or_default();
    let name = release.lines().find_map(|l| l.strip_prefix("PRETTY_NAME=")).unwrap_or("linux").trim_matches('"').to_owned();
    let kernel = std::fs::read_to_string("/proc/sys/kernel/osrelease").unwrap_or_default();
    let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default();
    let session = std::env::var("XDG_SESSION_TYPE").unwrap_or_default();
    format!("{name}, kernel {}, {desktop} on {session}", kernel.trim())
}

/// The app's own memory, each of WebView2's processes', by kind, and the system's, in MB: committed, which
/// stays as the system pages it out.
#[cfg(windows)]
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe")]
pub fn memory(environment: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Environment) -> String {
    use windows::Win32::System::Threading::GetCurrentProcess;
    // SAFETY: a stand-in for this process, which needs no closing.
    let mut all = vec![format!("app {}", committed(unsafe { GetCurrentProcess() }))];
    match webview2(environment) {
        Ok(processes) => all.extend(processes.into_iter().map(|(kind, pid)| format!("{kind} {}", of_process(pid)))),
        Err(e) => all.push(format!("webview2 unread: {e}")),
    }
    all.push(system_memory());
    all.join(", ")
}

/// WebView2's processes, by kind and id.
#[cfg(windows)]
#[expect(unsafe_code, reason = "webview2-com marks every COM call unsafe")]
fn webview2(
    environment: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Environment,
) -> windows::core::Result<Vec<(&'static str, u32)>> {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use windows::core::Interface;
    // SAFETY: the windows' environment, on its thread; ICoreWebView2Environment8 since WebView2 92.
    unsafe {
        let infos = environment.cast::<ICoreWebView2Environment8>()?.GetProcessInfos()?;
        let mut count = 0;
        infos.Count(&mut count)?;
        (0..count)
            .map(|i| {
                let info = infos.GetValueAtIndex(i)?;
                let (mut pid, mut kind) = (0, COREWEBVIEW2_PROCESS_KIND::default());
                info.ProcessId(&mut pid)?;
                info.Kind(&mut kind)?;
                let kind = match kind {
                    COREWEBVIEW2_PROCESS_KIND_BROWSER => "browser",
                    COREWEBVIEW2_PROCESS_KIND_RENDERER => "renderer",
                    COREWEBVIEW2_PROCESS_KIND_GPU => "gpu",
                    COREWEBVIEW2_PROCESS_KIND_UTILITY => "utility",
                    _ => "other",
                };
                Ok((kind, pid as u32))
            })
            .collect()
    }
}

#[cfg(windows)]
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe")]
fn of_process(pid: u32) -> String {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    // SAFETY: a handle of our own, closed after it is read.
    match unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) } {
        Ok(process) => {
            let committed = committed(process);
            // SAFETY: as above.
            let _ = unsafe { CloseHandle(process) };
            committed
        }
        Err(e) => format!("unread: {e}"),
    }
}

#[cfg(windows)]
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe")]
fn committed(process: windows::Win32::Foundation::HANDLE) -> String {
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX};
    let mut counters = PROCESS_MEMORY_COUNTERS_EX { cb: size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32, ..Default::default() };
    // SAFETY: an open handle, and the counters as long as `cb` says; the extended ones begin as the others.
    let read = unsafe { GetProcessMemoryInfo(process, (&raw mut counters).cast::<PROCESS_MEMORY_COUNTERS>(), counters.cb) };
    match read {
        Ok(()) => (counters.PrivateUsage >> 20).to_string(),
        Err(e) => format!("unread: {e}"),
    }
}

/// How much is free and in all, in MB, and how much in use, in percent.
#[cfg(windows)]
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe")]
fn system_memory() -> String {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut status = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    // SAFETY: as long as `dwLength` says.
    match unsafe { GlobalMemoryStatusEx(&mut status) } {
        Ok(()) => format!("system free {} of {}, {}% used", status.ullAvailPhys >> 20, status.ullTotalPhys >> 20, status.dwMemoryLoad),
        Err(e) => format!("system unread: {e}"),
    }
}
