use serde::{Deserialize, Serialize};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GxTelemetry {
    pub ram_used_gb: f64,
    pub total_system_ram_gb: f64,
    pub cpu_usage_percent: f32,
    pub upload_mbps: f64,
    pub download_mbps: f64,
    pub active_profiles_count: usize,
}

#[cfg(target_os = "windows")]
mod win_mem {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_QUOTA,
    };

    #[repr(C)]
    struct ProcessMemoryCountersEx {
        cb: u32,
        page_fault_count: u32,
        peak_working_set_size: usize,
        working_set_size: usize,
        quota_peak_paged_pool_usage: usize,
        quota_paged_pool_usage: usize,
        quota_peak_non_paged_pool_usage: usize,
        quota_non_paged_pool_usage: usize,
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
        private_usage: usize,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn K32GetProcessMemoryInfo(
            process: HANDLE,
            ppsmemcounters: *mut ProcessMemoryCountersEx,
            cb: u32,
        ) -> i32;
        fn K32EmptyWorkingSet(hprocess: HANDLE) -> i32;
    }

    /// Returns private memory bytes (matches Task Manager without double-counting shared xul.dll).
    pub fn process_private_bytes(pid: u32) -> Option<u64> {
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return None;
            }
            let mut pmc: ProcessMemoryCountersEx = std::mem::zeroed();
            pmc.cb = std::mem::size_of::<ProcessMemoryCountersEx>() as u32;
            let ok = K32GetProcessMemoryInfo(h, &mut pmc, pmc.cb);
            CloseHandle(h);
            if ok != 0 {
                // Min of private_usage and working_set_size closely matches Task Manager "Active Private Working Set"
                Some((pmc.private_usage.min(pmc.working_set_size)) as u64)
            } else {
                None
            }
        }
    }

    pub fn trim_process_working_set(pid: u32) {
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA, 0, pid);
            if !h.is_null() {
                let _ = K32EmptyWorkingSet(h);
                CloseHandle(h);
            }
        }
    }
}

/// Measures actual private RAM (GB) and CPU (%) consumed by all running Camoufox processes.
pub fn sample_camoufox_resources(sys: &mut System) -> (f64, f64, f32) {
    sys.refresh_processes(ProcessesToUpdate::All, true);
    sys.refresh_memory();

    let mut total_bytes: u64 = 0;
    let mut total_cpu: f32 = 0.0;

    for (pid, process) in sys.processes() {
        let name = process.name().to_string_lossy().to_lowercase();
        if name.contains("camoucat") || name.contains("camoufox") || name.contains("firefox") {
            #[cfg(target_os = "windows")]
            let bytes = win_mem::process_private_bytes(pid.as_u32())
                .unwrap_or_else(|| process.memory());
            #[cfg(not(target_os = "windows"))]
            let bytes = {
                let _ = pid;
                process.memory()
            };
            total_bytes = total_bytes.saturating_add(bytes);
            total_cpu += process.cpu_usage();
        }
    }

    let ram_used_gb = (total_bytes as f64) / (1024.0 * 1024.0 * 1024.0);
    let total_system_ram_gb = (sys.total_memory() as f64) / (1024.0 * 1024.0 * 1024.0);
    let cpu_count = sys.cpus().len().max(1) as f32;
    let normalized_cpu = (total_cpu / cpu_count).min(100.0);

    (
        (ram_used_gb * 100.0).round() / 100.0,
        (total_system_ram_gb * 10.0).round() / 10.0,
        (normalized_cpu * 10.0).round() / 10.0,
    )
}

/// Trims unused working-set RAM pages of Camoufox processes when switching profiles,
/// releasing hundreds of MB of idle memory back to Windows while keeping all tabs alive.
pub fn trim_camoufox_working_sets() {
    #[cfg(target_os = "windows")]
    {
        let mut sys = System::new();
        sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing(),
        );
        for (pid, process) in sys.processes() {
            let name = process.name().to_string_lossy().to_lowercase();
            if name.contains("camoucat") || name.contains("camoufox") || name.contains("firefox") {
                win_mem::trim_process_working_set(pid.as_u32());
            }
        }
    }
}

/// Applies real Windows Job Object RAM & CPU limits to a launched Camoufox process tree.
#[cfg(target_os = "windows")]
pub fn apply_process_limits(
    pid: u32,
    ram_limit_enabled: bool,
    ram_limit_gb: f64,
    ram_hard_limit: bool,
    cpu_limit_enabled: bool,
    cpu_limit_percent: u32,
) -> Result<(), String> {
    use std::mem::{size_of, zeroed};
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectCpuRateControlInformation,
        JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_CPU_RATE_CONTROL_INFORMATION, JOBOBJECT_CPU_RATE_CONTROL_INFORMATION_0,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_CPU_RATE_CONTROL_ENABLE,
        JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP, JOB_OBJECT_LIMIT_JOB_MEMORY,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
    };

    if !ram_limit_enabled && !cpu_limit_enabled {
        return Ok(());
    }

    unsafe {
        let job = CreateJobObjectW(null_mut(), null_mut());
        if job.is_null() {
            return Err("Не удалось создать Windows Job Object".to_string());
        }

        if ram_limit_enabled && ram_hard_limit {
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
            let bytes = (ram_limit_gb.max(0.5) * 1024.0 * 1024.0 * 1024.0) as usize;
            info.BasicLimitInformation.LimitFlags =
                JOB_OBJECT_LIMIT_JOB_MEMORY | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            info.JobMemoryLimit = bytes;

            let _ = SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
        }

        if cpu_limit_enabled {
            let pct = cpu_limit_percent.clamp(10, 100);
            let info = JOBOBJECT_CPU_RATE_CONTROL_INFORMATION {
                ControlFlags: JOB_OBJECT_CPU_RATE_CONTROL_ENABLE
                    | JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP,
                Anonymous: JOBOBJECT_CPU_RATE_CONTROL_INFORMATION_0 {
                    CpuRate: pct * 100, // 1..10000 (percentage * 100)
                },
            };

            let _ = SetInformationJobObject(
                job,
                JobObjectCpuRateControlInformation,
                &info as *const _ as *const _,
                size_of::<JOBOBJECT_CPU_RATE_CONTROL_INFORMATION>() as u32,
            );
        }

        let proc_handle = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
        if !proc_handle.is_null() {
            let _ = AssignProcessToJobObject(job, proc_handle);
            CloseHandle(proc_handle);
        }
        // Intentionally leak job handle for the lifetime of the browser process tree
        // so Windows keeps enforcing the limits while the profile is open.
    }

    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn apply_process_limits(
    _pid: u32,
    _ram_limit_enabled: bool,
    _ram_limit_gb: f64,
    _ram_hard_limit: bool,
    _cpu_limit_enabled: bool,
    _cpu_limit_percent: u32,
) -> Result<(), String> {
    Ok(())
}
