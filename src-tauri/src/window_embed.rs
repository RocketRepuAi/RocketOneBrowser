//! Embeds native Camoufox (MozillaWindowClass) windows inside RocketOne's main window on Windows,
//! giving a true single-window multi-profile tab experience with a single taskbar icon.

#[cfg(target_os = "windows")]
mod imp {
    use std::collections::HashSet;
    use std::ffi::c_void;
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, EnumWindows, GetClassNameW, GetWindowLongPtrW, GetWindowRect, IsWindow,
        IsWindowVisible, PostMessageW, SetParent, SetWindowLongPtrW, SetWindowPos, ShowWindow,
        GWL_EXSTYLE, GWL_STYLE, SWP_FRAMECHANGED, SWP_NOZORDER, SWP_SHOWWINDOW, SW_HIDE, SW_SHOW,
        WM_CLOSE, WS_CAPTION, WS_CHILD, WS_EX_APPWINDOW, WS_POPUP, WS_THICKFRAME, WS_VISIBLE,
    };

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
            let w = rect.right - rect.left;
            let h = rect.bottom - rect.top;
            if w < 200 || h < 150 {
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

    pub fn embed_window(
        child_hwnd: usize,
        parent_hwnd: usize,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
    ) {
        if child_hwnd == 0 || parent_hwnd == 0 {
            return;
        }
        unsafe {
            let child = child_hwnd as HWND;
            let parent = parent_hwnd as HWND;

            let style = GetWindowLongPtrW(child, GWL_STYLE) as u32;
            let new_style = (style & !(WS_CAPTION | WS_THICKFRAME | WS_POPUP)) | WS_CHILD | WS_VISIBLE;
            SetWindowLongPtrW(child, GWL_STYLE, new_style as isize);

            let ex_style = GetWindowLongPtrW(child, GWL_EXSTYLE) as u32;
            let new_ex_style = ex_style & !WS_EX_APPWINDOW;
            SetWindowLongPtrW(child, GWL_EXSTYLE, new_ex_style as isize);

            SetParent(child, parent);
            SetWindowPos(
                child,
                null_mut() as *mut c_void,
                x,
                y,
                width.max(200),
                height.max(200),
                SWP_NOZORDER | SWP_FRAMECHANGED | SWP_SHOWWINDOW,
            );
            BringWindowToTop(child);
        }
    }

    pub fn resize_embedded(child_hwnd: usize, x: i32, y: i32, width: i32, height: i32) {
        if !is_window_alive(child_hwnd) {
            return;
        }
        unsafe {
            SetWindowPos(
                child_hwnd as HWND,
                null_mut(),
                x,
                y,
                width.max(200),
                height.max(200),
                SWP_NOZORDER | SWP_SHOWWINDOW,
            );
        }
    }

    pub fn show_embedded(child_hwnd: usize) {
        if is_window_alive(child_hwnd) {
            unsafe {
                ShowWindow(child_hwnd as HWND, SW_SHOW);
                BringWindowToTop(child_hwnd as HWND);
            }
        }
    }

    pub fn hide_embedded(child_hwnd: usize) {
        if is_window_alive(child_hwnd) {
            unsafe {
                ShowWindow(child_hwnd as HWND, SW_HIDE);
            }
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

    pub fn snapshot_mozilla_windows() -> HashSet<usize> {
        HashSet::new()
    }
    pub fn find_new_mozilla_window(_before: &HashSet<usize>) -> Option<usize> {
        None
    }
    pub fn is_window_alive(_hwnd: usize) -> bool {
        false
    }
    pub fn embed_window(_c: usize, _p: usize, _x: i32, _y: i32, _w: i32, _h: i32) {}
    pub fn resize_embedded(_c: usize, _x: i32, _y: i32, _w: i32, _h: i32) {}
    pub fn show_embedded(_c: usize) {}
    pub fn hide_embedded(_c: usize) {}
    pub fn close_embedded(_c: usize) {}
}

pub use imp::*;
