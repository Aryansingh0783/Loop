//! Remembers where the main window was (position, size, which monitor,
//! maximized) and puts it back on the next launch. Only the main window is
//! tracked, and a saved position is ignored unless it is still on a connected
//! monitor, so unplugging a screen can never strand the window off-screen.

use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent};

const LABEL: &str = "main";
const MIN_W: u32 = 760;
const MIN_H: u32 = 480;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
struct State {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    maximized: bool,
}

/// Bumped on every move or resize; a save runs only when no newer event arrived while it waited.
static GENERATION: AtomicU64 = AtomicU64::new(0);

fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("window-state.json"))
}

fn load(app: &AppHandle) -> Option<State> {
    serde_json::from_slice(&std::fs::read(path(app)?).ok()?).ok()
}

/// The window's title strip must land on a real monitor, or the user would
/// have no way to drag it back.
fn grabbable(win: &WebviewWindow, s: &State) -> bool {
    let probe_x = s.x.saturating_add(120);
    let probe_y = s.y.saturating_add(16);
    win.available_monitors().unwrap_or_default().iter().any(|m| {
        let p = m.position();
        let z = m.size();
        probe_x >= p.x && probe_x < p.x + z.width as i32 && probe_y >= p.y && probe_y < p.y + z.height as i32
    })
}

/// Put the main window back where it was, then show it. The window is created
/// hidden so there is no flash at the default position.
/// The first window on a screen: 1280 x 820 where that fits with room to spare, otherwise most of the
/// work area, and maximized on a laptop-sized screen (1366 x 768, 1280 x 800, or 1920 x 1080 at 150%). Logical px in, logical out.
pub fn first_size(work_w: f64, work_h: f64) -> (f64, f64, bool) {
    if work_w < 1400.0 || work_h < 860.0 {
        return (work_w, work_h, true);
    }
    ((work_w * 0.86).min(1280.0), (work_h * 0.88).min(820.0), false)
}

/// Shrink a secondary window (the agent browser, a web chat) to fit the screen it opened on and
/// centre it there: their default sizes are taller than a 768-pixel laptop screen.
pub fn clamp_to_monitor(win: &WebviewWindow) {
    let Some(m) = win.current_monitor().ok().flatten().or_else(|| win.primary_monitor().ok().flatten()) else { return };
    let Ok(size) = win.outer_size() else { return };
    let area = m.work_area();
    let pw = size.width.min((area.size.width as f64 * 0.92) as u32);
    let ph = size.height.min((area.size.height as f64 * 0.92) as u32);
    if (pw, ph) != (size.width, size.height) {
        let _ = win.set_size(PhysicalSize::new(pw, ph));
    }
    let x = area.position.x + (area.size.width.saturating_sub(pw) / 2) as i32;
    let y = area.position.y + (area.size.height.saturating_sub(ph) / 2) as i32;
    let _ = win.set_position(PhysicalPosition::new(x, y));
}

/// Size and centre the window on the monitor it opens on, from that monitor's work area.
fn fit_to_monitor(win: &WebviewWindow) {
    let Some(m) = win.current_monitor().ok().flatten().or_else(|| win.primary_monitor().ok().flatten()) else { return };
    let scale = m.scale_factor().max(0.5);
    let area = m.work_area();
    let (lw, lh) = (area.size.width as f64 / scale, area.size.height as f64 / scale);
    let (w, h, max) = first_size(lw, lh);
    // Size it to fit first, even when it is maximized next: a window manager that ignores or delays the
    // maximize request (or none at all) would otherwise leave the 1280 x 820 default hanging off a small screen.
    let (pw, ph) = ((w * scale) as u32, (h * scale) as u32);
    let _ = win.set_size(PhysicalSize::new(pw, ph));
    let x = area.position.x + (area.size.width.saturating_sub(pw) / 2) as i32;
    let y = area.position.y + (area.size.height.saturating_sub(ph) / 2) as i32;
    let _ = win.set_position(PhysicalPosition::new(x, y));
    if max {
        let _ = win.maximize();
    }
}

pub fn restore_and_show(app: &AppHandle) {
    let Some(win) = app.get_webview_window(LABEL) else { return };
    let saved = load(app).filter(|s| grabbable(&win, s));
    if saved.is_none() {
        fit_to_monitor(&win);
    }
    if let Some(s) = saved {
        {
            // never larger than the monitor it is on (a window saved on a bigger screen)
            let (mut cap_w, mut cap_h) = (u32::MAX, u32::MAX);
            if let Some(m) = win.available_monitors().unwrap_or_default().into_iter().find(|m| {
                let (p, z) = (m.position(), m.size());
                s.x >= p.x && s.x < p.x + z.width as i32 && s.y >= p.y && s.y < p.y + z.height as i32
            }) {
                (cap_w, cap_h) = (m.work_area().size.width, m.work_area().size.height);
            }
            let (want_w, want_h) = (s.w.min(cap_w).max(MIN_W), s.h.min(cap_h).max(MIN_H));
            let _ = win.set_position(PhysicalPosition::new(s.x, s.y));
            // On Windows an undecorated window can come back a little bigger than
            // asked (the sizing call counts a title strip that is not drawn), which
            // made it creep taller on every launch. Measure what we got and correct.
            // Only there: on Linux (X11/Wayland) a resize is applied later, so the size read straight
            // back is the old one, and "correcting" it made the window grow or shrink on every launch.
            #[cfg(windows)]
            {
                let (mut req_w, mut req_h) = (want_w as i64, want_h as i64);
                for _ in 0..3 {
                    let _ = win.set_size(PhysicalSize::new(req_w.max(1) as u32, req_h.max(1) as u32));
                    match win.inner_size() {
                        Ok(got) if got.width != want_w || got.height != want_h => {
                            req_w += want_w as i64 - got.width as i64;
                            req_h += want_h as i64 - got.height as i64;
                        }
                        _ => break,
                    }
                }
            }
            #[cfg(not(windows))]
            let _ = win.set_size(PhysicalSize::new(want_w, want_h));
            if s.maximized {
                let _ = win.maximize();
            }
        }
    }
    let _ = win.show();
    let _ = win.set_focus();
}

fn save(app: &AppHandle) {
    let Some(win) = app.get_webview_window(LABEL) else { return };
    // A minimized window reports a parked position far off-screen; keep the last good one.
    if win.is_minimized().unwrap_or(false) {
        return;
    }
    let maximized = win.is_maximized().unwrap_or(false);
    let state = if maximized {
        // Remember the normal-size geometry so un-maximizing lands somewhere sensible.
        match load(app) {
            Some(prev) => State { maximized: true, ..prev },
            None => match (win.outer_position(), win.inner_size()) {
                (Ok(p), Ok(z)) => State { x: p.x, y: p.y, w: z.width, h: z.height, maximized: true },
                _ => return,
            },
        }
    } else {
        match (win.outer_position(), win.inner_size()) {
            (Ok(p), Ok(z)) => State { x: p.x, y: p.y, w: z.width, h: z.height, maximized: false },
            _ => return,
        }
    };
    let Some(file) = path(app) else { return };
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(json) = serde_json::to_vec(&state) {
        let _ = std::fs::write(file, json);
    }
}

/// Moves and resizes arrive in bursts; write once a burst has settled, and always on close.
pub fn on_event(app: &AppHandle, label: &str, event: &WindowEvent) {
    if label != LABEL {
        return;
    }
    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            // Save once the burst settles, so the final size is kept. Keeping the first event of a burst
            // instead stored a half-made size from the window's start-up (962 x 480 on Linux) and dropped the rest.
            let gen = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(600));
                if GENERATION.load(Ordering::SeqCst) == gen {
                    save(&app);
                }
            });
        }
        WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed => save(app),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn first_window_fits_the_screen() {
        assert_eq!(super::first_size(1366.0, 728.0), (1366.0, 728.0, true));
        assert_eq!(super::first_size(1366.0, 768.0), (1366.0, 768.0, true));
        assert_eq!(super::first_size(1280.0, 680.0), (1280.0, 680.0, true));
        assert_eq!(super::first_size(1920.0, 1040.0), (1280.0, 820.0, false));
        let (w, h, max) = super::first_size(1600.0, 900.0);
        assert!(!max && w <= 1600.0 * 0.86 + 0.01 && h <= 900.0 * 0.88 + 0.01);
    }
}
