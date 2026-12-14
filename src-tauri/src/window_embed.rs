//! Docks native Camoufox (`MozillaWindowClass`) windows seamlessly over RocketOne's viewport
//! using an OWNED `WS_POPUP` overlay (`GWLP_HWNDPARENT` + `WS_EX_TOOLWINDOW` + `SWP_ASYNCWINDOWPOS`).
//!
//! Why NOT `SetParent` (`WS_CHILD`)?
//! Cross-process `SetParent` attaches both processes' Win32 input queues synchronously, causing
//! classic cross-process `SendMessage` deadlocks and freezes between WebView2 and Firefox/Gecko.
//! Using an owned `WS_POPUP` with `SWP_ASYNCWINDOWPOS` + `ShowWindowAsync` keeps a single taskbar
//! icon (`WS_EX_TOOLWINDOW`), stays locked on top of RocketOne, resizes cleanly in all resolutions
//! (windowed & maximized), and NEVER deadlocks!

#[cfg(target_os = "windows")]
mod imp {
    use std::collections::HashSet;
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetClientRect, GetWindowLongPtrW, GetWindowRect, IsIconic,
        IsWindow, IsWindowVisible, IsZoomed, PostMessageW, SetWindowLongPtrW, SetWindowPos,
        ShowWindowAsync, GWL_EXSTYLE, GWL_STYLE, SWP_ASYNCWINDOWPOS, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOZORDER, SWP_SHOWWINDOW, SW_HIDE, SW_SHOW, WM_CLOSE, WS_BORDER,
        WS_CAPTION, WS_CHILD, WS_DLGFRAME, WS_EX_APPWINDOW, WS_EX_CLIENTEDGE,
        WS_EX_DLGMODALFRAME, WS_EX_STATICEDGE, WS_EX_TOOLWINDOW, WS_EX_WINDOWEDGE, WS_MAXIMIZE,
        WS_MINIMIZE, WS_POPUP, WS_SYSMENU, WS_THICKFRAME, WS_VISIBLE,
    };

    const GWLP_HWNDPARENT: i32 = -8;
    const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
    const DWMWCP_DONOTROUND: u32 = 1;
    const DWMWA_BORDER_COLOR: u32 = 34;
    const DWMWA_COLOR_NONE: u32 = 0xFFFFFFFE;

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: HWND,
            dwattribute: u32,
            pvattribute: *const std::ffi::c_void,
            cbattribute: u32,
        ) -> i32;
    }

    /// Returns `(screen_x, screen_y, width, height)` of the client viewport inside `parent_hwnd`,
    /// offset by `(left_px, top_px)`. Returns `None` if parent is minimized (`IsIconic`).
    pub fn get_viewport_screen_rect(
        parent_hwnd: usize,
        left_px: i32,
        top_px: i32,
    ) -> Option<(i32, i32, i32, i32)> {
        if parent_hwnd == 0 {
            return None;
        }
        unsafe {
            let parent = parent_hwnd as HWND;
            if IsIconic(parent) != 0 || IsWindowVisible(parent) == 0 {
                return None;
            }
            let mut rect = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            if GetClientRect(parent, &mut rect) == 0 {
                return None;
            }
            let client_w = rect.right - rect.left;
            let client_h = rect.bottom - rect.top;
            if client_w <= left_px + 100 || client_h <= top_px + 100 {
                return None;
            }
            let mut origin = POINT {
                x: left_px,
                y: top_px,
            };
            if ClientToScreen(parent, &mut origin) == 0 {
                return None;
            }
            Some((
                origin.x,
                origin.y,
                (client_w - left_px).max(240),
                (client_h - top_px).max(200),
            ))
        }
    }

    unsafe extern "system" fn enum_mozilla_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetWindowRect(hwnd, &mut rect) != 0 {
            if (rect.right - rect.left) < 200 || (rect.bottom - rect.top) < 150 {
                return 1;
            }
        }
        let mut class_buf = [0u16; 128];
        let len = GetClassNameW(hwnd, class_buf.as_mut_ptr(), class_buf.len() as i32);
        if len > 0 {
            let class_name = String::from_utf16_lossy(&class_buf[..len as usize]);
            if class_name == "MozillaWindowClass" {
                let list = &mut *(lparam as *mut Vec<usize>);
                list.push(hwnd as usize);
            }
        }
        1
    }

    pub fn snapshot_mozilla_windows() -> HashSet<usize> {
        let mut list: Vec<usize> = Vec::new();
        unsafe {
            EnumWindows(Some(enum_mozilla_proc), (&mut list as *mut Vec<usize>) as LPARAM);
        }
        list.into_iter().collect()
    }

    pub fn find_new_mozilla_window(before: &HashSet<usize>) -> Option<usize> {
        let current = snapshot_mozilla_windows();
        current.into_iter().find(|h| !before.contains(h))
    }

    pub fn is_window_alive(hwnd: usize) -> bool {
        if hwnd == 0 {
            return false;
        }
        unsafe { IsWindow(hwnd as HWND) != 0 }
    }

    pub fn is_window_maximized(hwnd: usize) -> bool {
        if hwnd == 0 {
            return false;
        }
        unsafe { IsZoomed(hwnd as HWND) != 0 }
    }

    /// Converts Camoufox window into a borderless owned overlay (`GWLP_HWNDPARENT`, NOT `SetParent`)
    /// with `WS_EX_TOOLWINDOW` (no second taskbar icon) and positions it asynchronously.
    pub fn embed_window(
        child_hwnd: usize,
        parent_hwnd: usize,
        screen_x: i32,
        screen_y: i32,
        width: i32,
        height: i32,
    ) {
        if child_hwnd == 0 || parent_hwnd == 0 {
            return;
        }
        unsafe {
            let child = child_hwnd as HWND;

            // Briefly hide before changing GWL_EXSTYLE -> WS_EX_TOOLWINDOW so Windows Shell
            // immediately removes any Camoufox taskbar button and redraws the borderless frame cleanly.
            ShowWindowAsync(child, SW_HIDE);
            std::thread::sleep(std::time::Duration::from_millis(15));

            let style = GetWindowLongPtrW(child, GWL_STYLE) as u32;
            let new_style = (style
                & !(WS_CAPTION
                    | WS_THICKFRAME
                    | WS_BORDER
                    | WS_DLGFRAME
                    | WS_SYSMENU
                    | WS_CHILD
                    | WS_MAXIMIZE
                    | WS_MINIMIZE))
                | WS_POPUP
                | WS_VISIBLE;
            SetWindowLongPtrW(child, GWL_STYLE, new_style as isize);

            // Hide from taskbar & Alt+Tab and strip all 3D/client/window edges
            let ex_style = GetWindowLongPtrW(child, GWL_EXSTYLE) as u32;
            let new_ex_style = (ex_style
                & !(WS_EX_APPWINDOW
                    | WS_EX_WINDOWEDGE
                    | WS_EX_CLIENTEDGE
                    | WS_EX_STATICEDGE
                    | WS_EX_DLGMODALFRAME))
                | WS_EX_TOOLWINDOW;
            SetWindowLongPtrW(child, GWL_EXSTYLE, new_ex_style as isize);

            // Disable Windows 11 rounded corners and 1px DWM border (keep DWM composition active so no GDI white frame)
            let corner: u32 = DWMWCP_DONOTROUND;
            let _ = DwmSetWindowAttribute(
                child,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                (&corner as *const u32) as *const std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            );
            let border_color: u32 = DWMWA_COLOR_NONE;
            let _ = DwmSetWindowAttribute(
                child,
                DWMWA_BORDER_COLOR,
                (&border_color as *const u32) as *const std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            );

            // Set owner (GWLP_HWNDPARENT) — keeps Camoufox above RocketOne WITHOUT attaching input queues!
            SetWindowLongPtrW(child, GWLP_HWNDPARENT, parent_hwnd as isize);

            SetWindowPos(
                child,
                null_mut(),
                screen_x,
                screen_y,
                width.max(240),
                height.max(200),
                SWP_NOZORDER | SWP_FRAMECHANGED | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS,
            );
        }
    }

    /// Ensures the Camoufox window stays 100% welded to RocketOne's viewport with zero border/drift.
    /// Does zero work (no SetWindowPos) when already aligned.
    pub fn enforce_monolithic_lock(
        child_hwnd: usize,
        parent_hwnd: usize,
        screen_x: i32,
        screen_y: i32,
        width: i32,
        height: i32,
    ) {
        if !is_window_alive(child_hwnd) || parent_hwnd == 0 {
            return;
        }
        let target_w = width.max(240);
        let target_h = height.max(200);
        unsafe {
            let child = child_hwnd as HWND;
            let style = GetWindowLongPtrW(child, GWL_STYLE) as u32;
            let ex_style = GetWindowLongPtrW(child, GWL_EXSTYLE) as u32;
            let bad_styles = WS_CAPTION
                | WS_THICKFRAME
                | WS_BORDER
                | WS_DLGFRAME
                | WS_SYSMENU
                | WS_CHILD
                | WS_MAXIMIZE
                | WS_MINIMIZE;
            let style_drifted = (style & bad_styles) != 0
                || (style & WS_POPUP) == 0
                || (ex_style & WS_EX_APPWINDOW) != 0
                || (ex_style & WS_EX_TOOLWINDOW) == 0;

            let mut rect = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            let rect_drifted = if GetWindowRect(child, &mut rect) != 0 {
                rect.left != screen_x
                    || rect.top != screen_y
                    || (rect.right - rect.left) != target_w
                    || (rect.bottom - rect.top) != target_h
            } else {
                true
            };

            if style_drifted {
                embed_window(child_hwnd, parent_hwnd, screen_x, screen_y, target_w, target_h);
            } else if rect_drifted {
                resize_embedded(child_hwnd, screen_x, screen_y, target_w, target_h);
            }
        }
    }

    pub fn resize_embedded(
        child_hwnd: usize,
        screen_x: i32,
        screen_y: i32,
        width: i32,
        height: i32,
    ) {
        if !is_window_alive(child_hwnd) {
            return;
        }
        unsafe {
            SetWindowPos(
                child_hwnd as HWND,
                null_mut(),
                screen_x,
                screen_y,
                width.max(240),
                height.max(200),
                SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS,
            );
        }
    }

    pub fn show_embedded(child_hwnd: usize) {
        if is_window_alive(child_hwnd) {
            unsafe {
                ShowWindowAsync(child_hwnd as HWND, SW_SHOW);
            }
        }
    }

    pub fn hide_embedded(child_hwnd: usize) {
        if is_window_alive(child_hwnd) {
            unsafe {
                ShowWindowAsync(child_hwnd as HWND, SW_HIDE);
            }
        }
    }

    /// Hides ALL visible `MozillaWindowClass` top-level windows (including any stray popups or detached tabs)
    /// so no Camoucat window is ever left behind when RocketOne hides to tray or switches views.
    pub fn hide_all_mozilla_windows() {
        for hwnd in snapshot_mozilla_windows() {
            hide_embedded(hwnd);
        }
    }

    pub fn close_embedded(child_hwnd: usize) {
        if is_window_alive(child_hwnd) {
            unsafe {
                PostMessageW(child_hwnd as HWND, WM_CLOSE, 0, 0);
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    use std::collections::HashSet;

    pub fn get_viewport_screen_rect(
        _parent_hwnd: usize,
        _left_px: i32,
        _top_px: i32,
    ) -> Option<(i32, i32, i32, i32)> {
        None
    }
    pub fn snapshot_mozilla_windows() -> HashSet<usize> {
        HashSet::new()
    }
    pub fn find_new_mozilla_window(_before: &HashSet<usize>) -> Option<usize> {
        None
    }
    pub fn is_window_alive(_hwnd: usize) -> bool {
        false
    }
    pub fn is_window_maximized(_hwnd: usize) -> bool {
        false
    }
    pub fn embed_window(_c: usize, _p: usize, _x: i32, _y: i32, _w: i32, _h: i32) {}
    pub fn enforce_monolithic_lock(_c: usize, _p: usize, _x: i32, _y: i32, _w: i32, _h: i32) {}
    pub fn resize_embedded(_c: usize, _x: i32, _y: i32, _w: i32, _h: i32) {}
    pub fn show_embedded(_c: usize) {}
    pub fn hide_embedded(_c: usize) {}
    pub fn hide_all_mozilla_windows() {}
    pub fn close_embedded(_c: usize) {}
}

pub use imp::*;
