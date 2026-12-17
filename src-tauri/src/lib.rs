mod app_updater;
mod automation;
mod camoufox;
mod cloudflare;
mod config;
mod gx_control;
mod power_tools;
mod proxy_router;
mod speeddial_server;
mod window_embed;
mod zapret;

use app_updater::AppReleaseInfo;
use automation::{
    load_automations, parse_variables_csv, save_automations, substitute_step_vars,
    AutomationBridge, AutomationProgress, AutomationScenario, AutomationStepLog,
};
use camoufox::CamoufoxReleaseInfo;
use chrono::Local;
use cloudflare::WarpStatus;
use config::{
    load_config, load_deleted_profiles, load_profiles, profile_data_dir, save_config,
    save_deleted_profiles, save_profiles, AppConfig, BrowserProfile, DeletedProfileEntry,
};
use gx_control::GxTelemetry;
use power_tools::{CatalogExtension, ProxyCheckResult, SavedProxy};
use proxy_router::{BandwidthController, ProfileProxyHandle, UpstreamMode};
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::process::Child;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use sysinfo::System;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindowBuilder, WindowEvent,
};
use tokio::sync::Mutex;
use zapret::ZapretReleaseInfo;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ConnectionPhase {
    Disconnected,
    StartingZapret,
    ConnectingCloudflare,
    Probing,
    Connected,
    Disconnecting,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub timestamp: String,
    pub level: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentStatus {
    pub camoufox_installed: bool,
    pub camoufox_version: Option<String>,
    pub zapret_installed: bool,
    pub cloudflare_installed: bool,
    pub zapret_version: Option<String>,
    pub strategies: Vec<String>,
    pub warp_status: WarpStatus,
    pub has_backup: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ZapretStatusSnapshot {
    pub phase: ConnectionPhase,
    pub active_strategy: Option<String>,
    pub latency_ms: Option<u64>,
    pub error_message: Option<String>,
    pub warp_status: WarpStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    pub strategy: String,
    pub success: bool,
    pub latency_ms: Option<u64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeProgressPayload {
    pub current_index: usize,
    pub total: usize,
    pub current_strategy: String,
    pub results: Vec<ProbeResult>,
}

pub struct RunningProfile {
    pub child: Child,
    pub proxy: ProfileProxyHandle,
    pub hwnd: Option<usize>,
    pub launched_at: Instant,
    pub last_active_at: Instant,
}

struct AtomicFlagReset<'a>(&'a AtomicBool);
impl<'a> Drop for AtomicFlagReset<'a> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

pub struct AppState {
    pub config: Mutex<AppConfig>,
    pub profiles: Mutex<Vec<BrowserProfile>>,
    pub deleted_profiles: Mutex<Vec<DeletedProfileEntry>>,
    pub proxies: Mutex<Vec<SavedProxy>>,
    pub automations: Mutex<Vec<AutomationScenario>>,
    pub automation_bridge: Arc<AutomationBridge>,
    pub running_profiles: Mutex<HashMap<String, RunningProfile>>,
    pub active_embedded_profile: Mutex<Option<String>>,
    pub zapret_status: Mutex<ZapretStatusSnapshot>,
    pub zapret_op_lock: Mutex<()>,
    pub last_warp_mode: Mutex<Option<String>>,
    pub last_zapret_strategy: Mutex<Option<String>>,
    pub cached_warp_status: Mutex<Option<(Instant, WarpStatus)>>,
    pub logs: Mutex<Vec<LogEntry>>,
    pub cancel_probe: Arc<AtomicBool>,
    pub telemetry_active: Arc<AtomicBool>,
    pub warp_socks_active: Arc<AtomicBool>,
    pub camoufox_updating: AtomicBool,
    pub zapret_updating: AtomicBool,
    pub app_updating: AtomicBool,
    pub started_in_background: AtomicBool,
    pub boot_launch_started: AtomicBool,
    pub cached_parent_hwnd: AtomicUsize,
    pub cached_scale_milli: AtomicU32,
    pub last_profile_menu_blur: Arc<std::sync::Mutex<Option<Instant>>>,
    pub last_geom_save: Arc<std::sync::Mutex<Option<Instant>>>,
    pub bandwidth: Arc<BandwidthController>,
}

impl AppState {
    pub fn new() -> Self {
        let cfg = load_config();
        let profiles = load_profiles();
        let deleted_profiles = load_deleted_profiles();
        let proxies = power_tools::load_proxies();
        let automations = load_automations();
        let bw = Arc::new(BandwidthController::new());
        bw.set_limit_mbps(cfg.net_limit_enabled, cfg.net_limit_mbps);

        Self {
            config: Mutex::new(cfg),
            profiles: Mutex::new(profiles),
            deleted_profiles: Mutex::new(deleted_profiles),
            proxies: Mutex::new(proxies),
            automations: Mutex::new(automations),
            automation_bridge: Arc::new(AutomationBridge::new()),
            running_profiles: Mutex::new(HashMap::new()),
            active_embedded_profile: Mutex::new(None),
            zapret_status: Mutex::new(ZapretStatusSnapshot {
                phase: ConnectionPhase::Disconnected,
                active_strategy: None,
                latency_ms: None,
                error_message: None,
                warp_status: WarpStatus::Disconnected,
            }),
            zapret_op_lock: Mutex::new(()),
            last_warp_mode: Mutex::new(None),
            last_zapret_strategy: Mutex::new(None),
            cached_warp_status: Mutex::new(None),
            logs: Mutex::new(Vec::new()),
            cancel_probe: Arc::new(AtomicBool::new(false)),
            telemetry_active: Arc::new(AtomicBool::new(false)),
            warp_socks_active: Arc::new(AtomicBool::new(false)),
            camoufox_updating: AtomicBool::new(false),
            zapret_updating: AtomicBool::new(false),
            app_updating: AtomicBool::new(false),
            started_in_background: AtomicBool::new(false),
            boot_launch_started: AtomicBool::new(false),
            cached_parent_hwnd: AtomicUsize::new(0),
            cached_scale_milli: AtomicU32::new(1000),
            last_profile_menu_blur: Arc::new(std::sync::Mutex::new(None)),
            last_geom_save: Arc::new(std::sync::Mutex::new(None)),
            bandwidth: bw,
        }
    }
}

async fn push_log(app: &AppHandle, state: &AppState, level: &str, message: impl Into<String>) {
    let entry = LogEntry {
        timestamp: Local::now().format("%H:%M:%S").to_string(),
        level: level.to_string(),
        message: message.into(),
    };
    {
        let mut logs = state.logs.lock().await;
        logs.push(entry.clone());
        if logs.len() > 300 {
            let excess = logs.len() - 300;
            logs.drain(0..excess);
        }
    }
    let _ = app.emit("log-entry", &entry);
}

async fn emit_zapret_status(app: &AppHandle, state: &AppState) {
    let snap = state.zapret_status.lock().await.clone();
    let _ = app.emit("zapret-status-changed", &snap);
}

async fn emit_running_profiles(app: &AppHandle, state: &AppState) {
    let ids: Vec<String> = state.running_profiles.lock().await.keys().cloned().collect();
    let _ = app.emit("running-profiles-changed", &ids);
}

async fn stop_zapret_internal(_state: &AppState) {
    tokio::task::spawn_blocking(zapret::stop_zapret_service)
        .await
        .ok();
}

async fn stop_all_profiles_internal(state: &AppState) {
    *state.active_embedded_profile.lock().await = None;
    let mut running = state.running_profiles.lock().await;
    let drained: Vec<RunningProfile> = running.drain().map(|(_, rp)| rp).collect();
    drop(running);

    for rp in &drained {
        if let Some(hwnd) = rp.hwnd {
            window_embed::hide_embedded(hwnd);
            window_embed::close_embedded(hwnd);
        }
    }
    let _ = tokio::task::spawn_blocking(move || {
        for mut rp in drained {
            rp.proxy.stop();
            let _ = rp.child.kill();
            let _ = rp.child.wait();
        }
        camoufox::kill_stray_camoufox();
    })
    .await;
}

fn get_main_viewport_rect(app: &AppHandle) -> Option<(usize, i32, i32, i32, i32)> {
    let (parent_hwnd, scale) = if let Some(state) = app.try_state::<AppState>() {
        let cached_h = state.cached_parent_hwnd.load(Ordering::Relaxed);
        let cached_s = state.cached_scale_milli.load(Ordering::Relaxed);
        if cached_h != 0 && cached_s > 0 {
            (cached_h, (cached_s as f64) / 1000.0)
        } else {
            let window = app.get_webview_window("main")?;
            let s = window.scale_factor().unwrap_or(1.0);
            #[cfg(target_os = "windows")]
            let h = window.hwnd().ok()?.0 as usize;
            #[cfg(not(target_os = "windows"))]
            let h = 0usize;
            state.cached_parent_hwnd.store(h, Ordering::Relaxed);
            state
                .cached_scale_milli
                .store((s * 1000.0).round() as u32, Ordering::Relaxed);
            (h, s)
        }
    } else {
        return None;
    };

    let is_maximized = window_embed::is_window_maximized(parent_hwnd);
    // Left Opera GX icon rail is 56px, top bar is 40px
    let left_px = (56.0 * scale).round() as i32;
    let top_px = (40.0 * scale).round() as i32;
    // In windowed mode, leave a 5px margin on right & bottom so Tauri's native resize handles remain grabbable!
    let edge_inset = if is_maximized {
        0
    } else {
        (5.0 * scale).round() as i32
    };

    let (sx, sy, w, h) = window_embed::get_viewport_screen_rect(parent_hwnd, left_px, top_px)?;
    Some((
        parent_hwnd,
        sx,
        sy,
        (w - edge_inset).max(240),
        (h - edge_inset).max(200),
    ))
}

async fn measure_connectivity(test_url: &str) -> Result<u64, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .user_agent("RocketOne/0.1")
        .build()
        .map_err(|e| format!("HTTP error: {e}"))?;

    let started = Instant::now();
    let resp = client
        .get(test_url)
        .send()
        .await
        .map_err(|e| format!("Нет ответа от {test_url}: {e}"))?;
    let elapsed = started.elapsed().as_millis() as u64;
    if resp.status().as_u16() < 500 {
        Ok(elapsed)
    } else {
        Err(format!("Сервер вернул статус {}", resp.status()))
    }
}

async fn wait_for_warp_connected(timeout_secs: u64, cancel: &AtomicBool) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    let mut disconnected_streak: u8 = 0;
    let mut last_reissue = Instant::now() - Duration::from_secs(10);
    let mut connecting_since: Option<Instant> = None;
    let mut did_bounce_connecting = false;
    let mut last_status = WarpStatus::Disconnected;

    while Instant::now() < deadline {
        if cancel.load(Ordering::Relaxed) {
            return Err("Отменено пользователем".to_string());
        }
        let status = tokio::task::spawn_blocking(cloudflare::get_status)
            .await
            .unwrap_or(WarpStatus::Disconnected);
        last_status = status.clone();

        match status {
            WarpStatus::Connected => return Ok(()),
            WarpStatus::NotInstalled => {
                return Err("Cloudflare One Client не установлен".to_string());
            }
            WarpStatus::Disconnected => {
                connecting_since = None;
                disconnected_streak = disconnected_streak.saturating_add(1);
                // If WARP raced with a prior disconnect teardown and settled in Disconnected, kick connect() again!
                if disconnected_streak >= 2 && last_reissue.elapsed() >= Duration::from_secs(3) {
                    disconnected_streak = 0;
                    last_reissue = Instant::now();
                    let _ = tokio::task::spawn_blocking(cloudflare::connect).await;
                }
            }
            WarpStatus::Connecting => {
                disconnected_streak = 0;
                let since = *connecting_since.get_or_insert_with(Instant::now);
                // After rapid OFF->ON cycles, Cloudflare WARP daemon can wedge in Connecting on a stale UDP socket.
                // A single clean disconnect -> 350ms -> connect bounce resets the handshake immediately.
                if !did_bounce_connecting && since.elapsed() >= Duration::from_secs(6) {
                    did_bounce_connecting = true;
                    connecting_since = None;
                    let _ = tokio::task::spawn_blocking(|| {
                        let _ = cloudflare::disconnect();
                        std::thread::sleep(Duration::from_millis(350));
                        let _ = cloudflare::connect();
                    })
                    .await;
                }
            }
            _ => {
                disconnected_streak = 0;
                connecting_since = None;
            }
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    Err(format!(
        "Таймаут подключения Cloudflare One Client (статус: {:?})",
        last_status
    ))
}

// ==================== Config & Environment ====================

#[tauri::command]
async fn get_config(state: State<'_, AppState>) -> Result<AppConfig, String> {
    Ok(state.config.lock().await.clone())
}

#[tauri::command]
async fn update_config(
    mut new_config: AppConfig,
    state: State<'_, AppState>,
) -> Result<AppConfig, String> {
    let mut cfg = state.config.lock().await;
    new_config.speed_dial_tiles = cfg.speed_dial_tiles.clone();
    new_config.last_active_profile_id = cfg.last_active_profile_id.clone();
    new_config.window_maximized = cfg.window_maximized;
    new_config.window_width = cfg.window_width;
    new_config.window_height = cfg.window_height;
    new_config.window_x = cfg.window_x;
    new_config.window_y = cfg.window_y;
    let boost_changed = new_config.startup_boost != cfg.startup_boost;
    let boost_enabled = new_config.startup_boost;
    save_config(&new_config)?;
    state
        .bandwidth
        .set_limit_mbps(new_config.net_limit_enabled, new_config.net_limit_mbps);
    *cfg = new_config.clone();
    drop(cfg);
    if boost_changed {
        let _ = tokio::task::spawn_blocking(move || {
            config::apply_windows_startup_boost(boost_enabled);
        })
        .await;
    }
    Ok(new_config)
}

#[tauri::command]
async fn get_environment_status(state: State<'_, AppState>) -> Result<EnvironmentStatus, String> {
    let cfg = state.config.lock().await.clone();

    // NEVER block UI startup on warp-cli.exe! Return cached status immediately (0ms).
    let warp_status = state
        .cached_warp_status
        .lock()
        .await
        .as_ref()
        .map(|(_, st)| st.clone())
        .unwrap_or(WarpStatus::Disconnected);

    Ok(EnvironmentStatus {
        camoufox_installed: camoufox::is_camoufox_installed(),
        camoufox_version: cfg.installed_camoufox_version,
        zapret_installed: zapret::is_zapret_installed(),
        cloudflare_installed: cloudflare::is_cloudflare_installed(),
        zapret_version: cfg.installed_zapret_version,
        strategies: zapret::list_strategies(),
        warp_status,
        has_backup: zapret::has_backup(),
    })
}

#[tauri::command]
async fn get_logs(state: State<'_, AppState>) -> Result<Vec<LogEntry>, String> {
    Ok(state.logs.lock().await.clone())
}

#[tauri::command]
async fn clear_logs(state: State<'_, AppState>) -> Result<(), String> {
    state.logs.lock().await.clear();
    Ok(())
}

// ==================== Profiles & Camoufox ====================

#[tauri::command]
async fn get_profiles(state: State<'_, AppState>) -> Result<Vec<BrowserProfile>, String> {
    Ok(state.profiles.lock().await.clone())
}

#[tauri::command]
async fn get_running_profiles(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    Ok(state.running_profiles.lock().await.keys().cloned().collect())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateProfileInput {
    name: String,
    tag: String,
    tag_color: String,
    #[serde(default)]
    status: String,
    network_mode: String,
    custom_proxy: String,
    os_preset: String,
    #[serde(default)]
    timezone: String,
    #[serde(default)]
    language: String,
    #[serde(default)]
    geo_latitude: Option<f64>,
    #[serde(default)]
    geo_longitude: Option<f64>,
    #[serde(default)]
    webrtc_ip: Option<String>,
    #[serde(default)]
    user_agent: Option<String>,
    #[serde(default)]
    oscpu: Option<String>,
    #[serde(default)]
    screen_width: Option<u32>,
    #[serde(default)]
    screen_height: Option<u32>,
    #[serde(default)]
    cpu_cores: Option<u32>,
    #[serde(default)]
    device_memory: Option<u8>,
    #[serde(default)]
    device_pixel_ratio: Option<f64>,
    #[serde(default)]
    webgl_vendor: Option<String>,
    #[serde(default)]
    webgl_renderer: Option<String>,
    #[serde(default)]
    initial_cookies: Option<String>,
    notes: String,
}

#[tauri::command]
async fn create_profile(
    input: CreateProfileInput,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BrowserProfile, String> {
    let id = format!("prof-{:x}", rand::thread_rng().gen::<u64>());
    let mut fp = camoufox::generate_fingerprint(&input.os_preset);
    if !input.timezone.trim().is_empty() {
        fp.timezone = input.timezone.trim().to_string();
    }
    if !input.language.trim().is_empty() {
        fp.language = input.language.trim().to_string();
    }
    fp.geo_latitude = input.geo_latitude;
    fp.geo_longitude = input.geo_longitude;
    fp.webrtc_ip = input
        .webrtc_ip
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    if let Some(oscpu) = input.oscpu.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        // Also sync the OS token inside default UA if user did not pass a custom UA
        if input.user_agent.as_deref().map(str::trim).unwrap_or("").is_empty() {
            if !fp.oscpu.is_empty() && fp.user_agent.contains(&fp.oscpu) {
                fp.user_agent = fp.user_agent.replace(&fp.oscpu, &oscpu);
            }
        }
        fp.oscpu = oscpu;
    }
    if let Some(ua) = input.user_agent.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        fp.user_agent = ua;
        fp.custom_user_agent = true;
    }
    if let Some(sw) = input.screen_width.filter(|&w| w >= 800 && w <= 7680) {
        fp.screen_width = sw;
    }
    if let Some(sh) = input.screen_height.filter(|&h| h >= 600 && h <= 4320) {
        fp.screen_height = sh;
    }
    if let Some(cores) = input.cpu_cores.filter(|&c| c >= 1 && c <= 128) {
        fp.cpu_cores = cores;
    }
    if let Some(mem) = input.device_memory.filter(|&m| m >= 1 && m <= 128) {
        fp.device_memory = mem;
    }
    if let Some(dpr) = input.device_pixel_ratio.filter(|&d| d >= 0.75 && d <= 4.0) {
        fp.device_pixel_ratio = dpr;
    }
    if let Some(vendor) = input.webgl_vendor.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        fp.webgl_vendor = vendor;
    }
    if let Some(renderer) = input.webgl_renderer.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        fp.webgl_renderer = renderer;
    }

    let profile = BrowserProfile {
        id,
        name: if input.name.trim().is_empty() {
            "Новый профиль".to_string()
        } else {
            input.name.trim().to_string()
        },
        tag: if input.tag.trim().is_empty() {
            "Профиль".to_string()
        } else {
            input.tag.trim().to_string()
        },
        tag_color: input.tag_color,
        status: if input.status.trim().is_empty() {
            "new".to_string()
        } else {
            input.status.trim().to_string()
        },
        network_mode: input.network_mode,
        custom_proxy: input.custom_proxy.trim().to_string(),
        notes: input.notes.trim().to_string(),
        created_at: Local::now().format("%d.%m.%Y").to_string(),
        fingerprint: fp,
    };

    let mut list = state.profiles.lock().await;
    list.push(profile.clone());
    save_profiles(&list)?;
    drop(list);

    let mut cookies_msg = String::new();
    if let Some(raw_cookies) = input.initial_cookies.filter(|s| !s.trim().is_empty()) {
        let pid_c = profile.id.clone();
        match tokio::task::spawn_blocking(move || {
            power_tools::stage_cookies_for_import(&pid_c, &raw_cookies)
        })
        .await
        {
            Ok(Ok(cnt)) => {
                cookies_msg = format!(", загружено кук: {cnt}");
            }
            Ok(Err(e)) => {
                return Err(format!("Профиль создан, но ошибка разбора кук: {e}"));
            }
            Err(_) => {}
        }
    }

    push_log(
        &app,
        &state,
        "success",
        format!(
            "Создан профиль «{}» ({}, {}, {}{})",
            profile.name,
            profile.fingerprint.os_preset,
            profile.fingerprint.timezone,
            profile.fingerprint.language,
            cookies_msg
        ),
    )
    .await;
    Ok(profile)
}

#[tauri::command]
async fn update_profile(
    profile: BrowserProfile,
    state: State<'_, AppState>,
) -> Result<BrowserProfile, String> {
    let mut list = state.profiles.lock().await;
    if let Some(existing) = list.iter_mut().find(|p| p.id == profile.id) {
        *existing = profile.clone();
    } else {
        return Err("Профиль не найден".to_string());
    }
    save_profiles(&list)?;
    Ok(profile)
}

#[tauri::command]
async fn regenerate_profile_fingerprint(
    profile_id: String,
    os_preset: String,
    state: State<'_, AppState>,
) -> Result<BrowserProfile, String> {
    let mut list = state.profiles.lock().await;
    let target = list
        .iter_mut()
        .find(|p| p.id == profile_id)
        .ok_or_else(|| "Профиль не найден".to_string())?;
    let prev_tz = target.fingerprint.timezone.clone();
    let prev_lang = target.fingerprint.language.clone();
    let mut next_fp = camoufox::generate_fingerprint(&os_preset);
    if !prev_tz.is_empty() {
        next_fp.timezone = prev_tz;
    }
    if !prev_lang.is_empty() {
        next_fp.language = prev_lang;
    }
    target.fingerprint = next_fp;
    let updated = target.clone();
    save_profiles(&list)?;
    Ok(updated)
}

#[tauri::command]
async fn delete_profile(
    profile_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    // Gracefully stop if running so sessionstore.jsonlz4 flushes before archiving
    if let Some(mut rp) = state.running_profiles.lock().await.remove(&profile_id) {
        if let Some(hwnd) = rp.hwnd {
            window_embed::close_embedded(hwnd);
            for _ in 0..15 {
                tokio::time::sleep(Duration::from_millis(100)).await;
                if !window_embed::is_window_alive(hwnd) {
                    break;
                }
            }
        }
        rp.proxy.stop();
        let _ = rp.child.kill();
        let _ = rp.child.wait();
    }
    {
        let mut active = state.active_embedded_profile.lock().await;
        if active.as_deref() == Some(profile_id.as_str()) {
            *active = None;
            let _ = app.emit("active-browser-changed", Option::<String>::None);
        }
    }
    emit_running_profiles(&app, &state).await;

    let removed_profile = {
        let mut list = state.profiles.lock().await;
        let pos = list.iter().position(|p| p.id == profile_id);
        let removed = pos.map(|i| list.remove(i));
        save_profiles(&list)?;
        removed
    };

    if let Some(prof) = removed_profile {
        let entry = DeletedProfileEntry {
            profile: prof.clone(),
            deleted_at: Local::now().format("%d.%m.%Y %H:%M").to_string(),
        };
        let mut history = state.deleted_profiles.lock().await;
        history.retain(|e| e.profile.id != prof.id);
        history.insert(0, entry);
        save_deleted_profiles(&history)?;
        push_log(
            &app,
            &state,
            "info",
            format!("Профиль «{}» перемещён в историю (можно восстановить)", prof.name),
        )
        .await;
    }

    Ok(())
}

#[tauri::command]
async fn get_deleted_profiles(
    state: State<'_, AppState>,
) -> Result<Vec<DeletedProfileEntry>, String> {
    Ok(state.deleted_profiles.lock().await.clone())
}

#[tauri::command]
async fn restore_profile(
    profile_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BrowserProfile, String> {
    let entry = {
        let mut history = state.deleted_profiles.lock().await;
        let pos = history
            .iter()
            .position(|e| e.profile.id == profile_id)
            .ok_or_else(|| "Профиль не найден в истории".to_string())?;
        let removed = history.remove(pos);
        save_deleted_profiles(&history)?;
        removed
    };

    let restored = entry.profile.clone();
    {
        let mut list = state.profiles.lock().await;
        list.retain(|p| p.id != restored.id);
        list.push(restored.clone());
        save_profiles(&list)?;
    }

    push_log(
        &app,
        &state,
        "success",
        format!("Профиль «{}» восстановлен из истории", restored.name),
    )
    .await;
    Ok(restored)
}

#[tauri::command]
async fn purge_deleted_profile(
    profile_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    {
        let mut history = state.deleted_profiles.lock().await;
        history.retain(|e| e.profile.id != profile_id);
        save_deleted_profiles(&history)?;
    }
    let dir = profile_data_dir(&profile_id);
    if dir.exists() {
        let _ = fs::remove_dir_all(&dir);
    }
    push_log(
        &app,
        &state,
        "info",
        "Профиль окончательно удалён с диска".to_string(),
    )
    .await;
    Ok(())
}

#[tauri::command]
async fn launch_profile(profile_id: String, app: AppHandle) -> Result<(), String> {
    launch_profile_internal(profile_id, app).await
}

async fn launch_profile_internal(profile_id: String, app: AppHandle) -> Result<(), String> {
    let state = app
        .try_state::<AppState>()
        .ok_or_else(|| "Состояние приложения не инициализировано".to_string())?;

    // Self-heal: if already in running_profiles, focus it if alive; remove & relaunch if dead/stuck!
    let existing_hwnd: Option<Option<usize>> = {
        let mut running = state.running_profiles.lock().await;
        if let Some(rp) = running.get(&profile_id) {
            let alive = rp.hwnd.map(window_embed::is_window_alive).unwrap_or(false);
            let still_booting = rp.hwnd.is_none() && rp.launched_at.elapsed() < Duration::from_secs(10);
            if alive {
                Some(rp.hwnd)
            } else if still_booting {
                return Ok(());
            } else {
                if let Some(mut dead) = running.remove(&profile_id) {
                    dead.proxy.stop();
                    let _ = dead.child.kill();
                }
                None
            }
        } else {
            None
        }
    };

    if let Some(Some(hwnd)) = existing_hwnd {
        if let Some((parent_hwnd, x, y, w, h)) = get_main_viewport_rect(&app) {
            let running = state.running_profiles.lock().await;
            for (id, rp) in running.iter() {
                if id != &profile_id {
                    if let Some(oh) = rp.hwnd {
                        window_embed::hide_embedded(oh);
                    }
                }
            }
            drop(running);
            window_embed::enforce_monolithic_lock(hwnd, parent_hwnd, x, y, w, h);
            window_embed::show_embedded(hwnd);
        }
        *state.active_embedded_profile.lock().await = Some(profile_id.clone());
        let _ = app.emit("active-browser-changed", Some(profile_id));
        return Ok(());
    }

    {
        let mut cfg_guard = state.config.lock().await;
        if cfg_guard.last_active_profile_id.as_deref() != Some(profile_id.as_str()) {
            cfg_guard.last_active_profile_id = Some(profile_id.clone());
            let _ = save_config(&cfg_guard);
        }
    }

    let profile = if profile_id == "__default__" {
        BrowserProfile {
            id: "__default__".to_string(),
            name: "Без профиля".to_string(),
            tag: "Обычный".to_string(),
            tag_color: "#71717a".to_string(),
            status: "active".to_string(),
            network_mode: "zapretone".to_string(),
            custom_proxy: String::new(),
            notes: String::new(),
            created_at: String::new(),
            fingerprint: camoufox::generate_fingerprint("windows"),
        }
    } else {
        state
            .profiles
            .lock()
            .await
            .iter()
            .find(|p| p.id == profile_id)
            .cloned()
            .ok_or_else(|| "Профиль не найден".to_string())?
    };

    let cfg = state.config.lock().await.clone();

    let upstream = match profile.network_mode.as_str() {
        "zapretone" => UpstreamMode::ZapretOne {
            warp_socks_active: state.warp_socks_active.clone(),
        },
        "custom" => UpstreamMode::Custom(profile.custom_proxy.clone()),
        _ => UpstreamMode::Direct,
    };

    let proxy = proxy_router::start_profile_proxy(upstream, state.bandwidth.clone()).await?;
    let proxy_port = proxy.port;

    let before_hwnds = window_embed::snapshot_mozilla_windows();

    let child = match camoufox::launch_camoufox_profile(&profile, &cfg, proxy_port) {
        Ok(c) => c,
        Err(err) => {
            let mut p = proxy;
            p.stop();
            push_log(&app, &state, "error", &err).await;
            return Err(err);
        }
    };

    let pid = child.id();
    let _ = gx_control::apply_process_limits(
        pid,
        cfg.ram_limit_enabled,
        cfg.ram_limit_gb,
        cfg.ram_hard_limit,
        cfg.cpu_limit_enabled,
        cfg.cpu_limit_percent,
    );

    state.running_profiles.lock().await.insert(
        profile_id.clone(),
        RunningProfile {
            child,
            proxy,
            hwnd: None,
            launched_at: Instant::now(),
            last_active_at: Instant::now(),
        },
    );

    emit_running_profiles(&app, &state).await;
    push_log(
        &app,
        &state,
        "success",
        format!(
            "Запущен профиль «{}» (PID {}, прокси-порт {})",
            profile.name, pid, proxy_port
        ),
    )
    .await;

    // Background task: detect the new Camoufox window and embed it inside RocketOne
    let app_for_embed = app.clone();
    let pid_str = profile_id.clone();
    tauri::async_runtime::spawn(async move {
        let mut embedded = false;
        for _ in 0..350 {
            tokio::time::sleep(Duration::from_millis(40)).await;
            if let Some(new_hwnd) = window_embed::find_new_mozilla_window(&before_hwnds) {
                // Give Gecko 80ms to finish its initial ShowWindow before stripping WS_CAPTION / WS_EX_APPWINDOW
                tokio::time::sleep(Duration::from_millis(80)).await;
                let Some(st) = app_for_embed.try_state::<AppState>() else {
                    break;
                };
                // ALWAYS store rp.hwnd even if main window is momentarily not visible yet!
                {
                    let mut running = st.running_profiles.lock().await;
                    if let Some(rp) = running.get_mut(&pid_str) {
                        rp.hwnd = Some(new_hwnd);
                        rp.last_active_at = Instant::now();
                    }
                    if let Some((parent_hwnd, x, y, w, h)) = get_main_viewport_rect(&app_for_embed) {
                        window_embed::embed_window(new_hwnd, parent_hwnd, x, y, w, h);
                        for (other_id, other_rp) in running.iter() {
                            if other_id != &pid_str {
                                if let Some(oh) = other_rp.hwnd {
                                    window_embed::hide_embedded(oh);
                                }
                            }
                        }
                    } else {
                        window_embed::hide_embedded(new_hwnd);
                    }
                }
                *st.active_embedded_profile.lock().await = Some(pid_str.clone());
                let _ = app_for_embed.emit("active-browser-changed", Some(pid_str.clone()));
                embedded = true;

                // Camoufox may re-apply its persisted xulstore.json size or WS_CAPTION ~200-600ms after first paint;
                // enforce monolithic style & exact viewport rect so titlebar/taskbar icon never reappear!
                for delay_ms in [200u64, 600u64] {
                    tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                    if let Some(st2) = app_for_embed.try_state::<AppState>() {
                        let is_still_active =
                            st2.active_embedded_profile.lock().await.as_deref() == Some(pid_str.as_str());
                        if is_still_active {
                            if let Some((ph, rx, ry, rw, rh)) = get_main_viewport_rect(&app_for_embed) {
                                window_embed::enforce_monolithic_lock(new_hwnd, ph, rx, ry, rw, rh);
                            }
                        }
                    }
                }
                break;
            }
        }
        if !embedded {
            if let Some(st) = app_for_embed.try_state::<AppState>() {
                if let Some(mut rp) = st.running_profiles.lock().await.remove(&pid_str) {
                    rp.proxy.stop();
                    let _ = rp.child.kill();
                }
                emit_running_profiles(&app_for_embed, &st).await;
                push_log(
                    &app_for_embed,
                    &st,
                    "error",
                    "Окно Camoufox не появилось за 15 сек (возможно, профиль был занят). Попробуйте снова.",
                )
                .await;
            }
        }
    });

    Ok(())
}

#[tauri::command]
async fn focus_embedded_profile(
    profile_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let target_hwnd = {
        let mut running = state.running_profiles.lock().await;
        if let Some(rp) = running.get_mut(&profile_id) {
            rp.last_active_at = Instant::now();
            rp.hwnd
        } else {
            None
        }
    };
    let Some(hwnd) = target_hwnd.filter(|h| window_embed::is_window_alive(*h)) else {
        return launch_profile_internal(profile_id, app).await;
    };

    let Some((parent_hwnd, x, y, w, h)) = get_main_viewport_rect(&app) else {
        return Ok(());
    };
    let running = state.running_profiles.lock().await;
    for (id, rp) in running.iter() {
        if id != &profile_id {
            if let Some(oh) = rp.hwnd {
                window_embed::hide_embedded(oh);
            }
        }
    }
    let running_count = running.len();
    drop(running);

    window_embed::enforce_monolithic_lock(hwnd, parent_hwnd, x, y, w, h);
    window_embed::show_embedded(hwnd);
    *state.active_embedded_profile.lock().await = Some(profile_id.clone());
    let _ = app.emit("active-browser-changed", Some(profile_id));
    if running_count > 1 {
        tokio::task::spawn_blocking(gx_control::trim_camoufox_working_sets);
    }
    Ok(())
}

#[tauri::command]
async fn hide_all_embedded(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let running = state.running_profiles.lock().await;
    for rp in running.values() {
        if let Some(hwnd) = rp.hwnd {
            window_embed::hide_embedded(hwnd);
        }
    }
    drop(running);
    window_embed::hide_all_mozilla_windows();
    *state.active_embedded_profile.lock().await = None;
    let _ = app.emit("active-browser-changed", Option::<String>::None);
    Ok(())
}

#[tauri::command]
async fn get_active_browser(state: State<'_, AppState>) -> Result<Option<String>, String> {
    Ok(state.active_embedded_profile.lock().await.clone())
}

#[tauri::command]
async fn set_telemetry_active(active: bool, state: State<'_, AppState>) -> Result<(), String> {
    state.telemetry_active.store(active, Ordering::Relaxed);
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProfileMenuSnapshot {
    accent_color: String,
    profiles: Vec<BrowserProfile>,
    running_ids: Vec<String>,
    active_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProfileMenuActionPayload {
    action: String,
    profile_id: Option<String>,
}

#[tauri::command]
async fn toggle_profile_menu(
    anchor_right_css: f64,
    anchor_bottom_css: f64,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    // If the menu is currently visible OR was just auto-hidden by clicking this very button (<250ms ago),
    // keep it closed instead of immediately re-opening it!
    if let Some(existing) = app.get_webview_window("profile-menu") {
        if existing.is_visible().unwrap_or(false) {
            let _ = existing.hide();
            return Ok(());
        }
    }
    if let Ok(mut guard) = state.last_profile_menu_blur.lock() {
        if let Some(t) = *guard {
            if t.elapsed() < Duration::from_millis(250) {
                *guard = None;
                return Ok(());
            }
        }
    }

    let Some((main_hwnd, sx, sy, _cw, _ch)) = get_main_viewport_rect(&app) else {
        return Ok(());
    };
    let Some(main_win) = app.get_webview_window("main") else {
        return Ok(());
    };
    let scale = main_win.scale_factor().unwrap_or(1.0);
    let (client_x, client_y) = window_embed::get_viewport_screen_rect(main_hwnd, 0, 0)
        .map(|(x, y, _, _)| (x, y))
        .unwrap_or((sx, sy));

    let accent_color = state.config.lock().await.accent_color.clone();
    let profiles = state.profiles.lock().await.clone();
    let running_ids: Vec<String> = state.running_profiles.lock().await.keys().cloned().collect();
    let active_id = state.active_embedded_profile.lock().await.clone();

    let profiles_count = profiles.len();
    let logical_w = 278.0_f64;
    let logical_h = (182.0 + (profiles_count as f64) * 52.0).min(440.0);
    let phys_w = (logical_w * scale).round() as u32;
    let phys_h = (logical_h * scale).round() as u32;
    let phys_x = client_x + ((anchor_right_css - logical_w).max(8.0) * scale).round() as i32;
    let phys_y = client_y + ((anchor_bottom_css + 4.0) * scale).round() as i32;

    let snapshot = ProfileMenuSnapshot {
        accent_color,
        profiles,
        running_ids,
        active_id,
    };

    if let Some(win) = app.get_webview_window("profile-menu") {
        let _ = win.set_size(PhysicalSize::new(phys_w, phys_h));
        let _ = win.set_position(PhysicalPosition::new(phys_x, phys_y));
        let _ = app.emit_to("profile-menu", "profile-menu-refresh", &snapshot);
        let _ = win.show();
        let _ = win.set_focus();
    } else {
        let win = WebviewWindowBuilder::new(
            &app,
            "profile-menu",
            WebviewUrl::App("index.html?popup=profile-menu".into()),
        )
        .title("Профили RocketOne")
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .inner_size(logical_w, logical_h)
        .build()
        .map_err(|e| format!("Не удалось открыть меню профилей: {e}"))?;

        let _ = win.set_size(PhysicalSize::new(phys_w, phys_h));
        let _ = win.set_position(PhysicalPosition::new(phys_x, phys_y));
        let _ = win.show();
        let _ = win.set_focus();
    }

    Ok(())
}

#[tauri::command]
async fn profile_menu_action(
    action: String,
    profile_id: Option<String>,
    app: AppHandle,
) -> Result<(), String> {
    if let Some(menu) = app.get_webview_window("profile-menu") {
        let _ = menu.hide();
    }
    let _ = app.emit_to(
        "main",
        "profile-menu-action",
        ProfileMenuActionPayload { action, profile_id },
    );
    Ok(())
}

#[tauri::command]
async fn open_tab_context_menu(
    anchor_x_css: f64,
    anchor_y_css: f64,
    height_css: f64,
    payload: serde_json::Value,
    app: AppHandle,
) -> Result<(), String> {
    let Some((main_hwnd, sx, sy, cw, _ch)) = get_main_viewport_rect(&app) else {
        return Ok(());
    };
    let Some(main_win) = app.get_webview_window("main") else {
        return Ok(());
    };
    let scale = main_win.scale_factor().unwrap_or(1.0);
    let (client_x, client_y) = window_embed::get_viewport_screen_rect(main_hwnd, 0, 0)
        .map(|(x, y, _, _)| (x, y))
        .unwrap_or((sx, sy));

    let logical_w = 228.0_f64;
    let logical_h = height_css.clamp(96.0, 340.0);
    let phys_w = (logical_w * scale).round() as u32;
    let phys_h = (logical_h * scale).round() as u32;
    let max_x = client_x + cw - (phys_w as i32) - 6;
    let phys_x = (client_x + (anchor_x_css * scale).round() as i32)
        .min(max_x)
        .max(client_x + 6);
    let phys_y = client_y + ((anchor_y_css + 4.0) * scale).round() as i32;

    if let Some(win) = app.get_webview_window("tab-context-menu") {
        let _ = win.set_size(PhysicalSize::new(phys_w, phys_h));
        let _ = win.set_position(PhysicalPosition::new(phys_x, phys_y));
        let _ = app.emit_to("tab-context-menu", "tab-context-refresh", &payload);
        let _ = win.show();
        let _ = win.set_focus();
    } else {
        let win = WebviewWindowBuilder::new(
            &app,
            "tab-context-menu",
            WebviewUrl::App("index.html?popup=tab-context-menu".into()),
        )
        .title("Меню вкладки")
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .inner_size(logical_w, logical_h)
        .build()
        .map_err(|e| format!("Не удалось открыть контекстное меню: {e}"))?;

        let _ = win.set_size(PhysicalSize::new(phys_w, phys_h));
        let _ = win.set_position(PhysicalPosition::new(phys_x, phys_y));
        let _ = win.show();
        let _ = win.set_focus();
        let app_clone = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(120)).await;
            let _ = app_clone.emit_to("tab-context-menu", "tab-context-refresh", &payload);
        });
    }
    Ok(())
}

#[tauri::command]
async fn tab_context_menu_action(
    payload: serde_json::Value,
    app: AppHandle,
) -> Result<(), String> {
    if let Some(menu) = app.get_webview_window("tab-context-menu") {
        let _ = menu.hide();
    }
    let _ = app.emit_to("main", "tab-context-action", &payload);
    Ok(())
}

#[tauri::command]
async fn stop_profile(
    profile_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if let Some(mut rp) = state.running_profiles.lock().await.remove(&profile_id) {
        if let Some(hwnd) = rp.hwnd {
            window_embed::close_embedded(hwnd);
            // Give Firefox up to 1.5s to flush sessionstore.jsonlz4 cleanly before force-killing
            for _ in 0..15 {
                tokio::time::sleep(Duration::from_millis(100)).await;
                if !window_embed::is_window_alive(hwnd) {
                    break;
                }
            }
        }
        rp.proxy.stop();
        let _ = rp.child.kill();
        let _ = rp.child.wait();
    }
    let next_active: Option<(String, Option<usize>)> = {
        let mut active = state.active_embedded_profile.lock().await;
        if active.as_deref() == Some(profile_id.as_str()) {
            let running = state.running_profiles.lock().await;
            if let Some((next_id, next_rp)) = running.iter().next() {
                let next_pair = (next_id.clone(), next_rp.hwnd);
                *active = Some(next_id.clone());
                Some(next_pair)
            } else {
                *active = None;
                let _ = app.emit("active-browser-changed", Option::<String>::None);
                None
            }
        } else {
            None
        }
    };
    if let Some((next_id, next_hwnd)) = next_active {
        if let (Some(hwnd), Some((_, x, y, w, h))) = (next_hwnd, get_main_viewport_rect(&app)) {
            window_embed::resize_embedded(hwnd, x, y, w, h);
            window_embed::show_embedded(hwnd);
        }
        let _ = app.emit("active-browser-changed", Some(next_id));
    }
    emit_running_profiles(&app, &state).await;
    push_log(&app, &state, "info", "Окно профиля остановлено").await;
    Ok(())
}

#[tauri::command]
async fn check_camoufox_update(state: State<'_, AppState>) -> Result<CamoufoxReleaseInfo, String> {
    let installed = state.config.lock().await.installed_camoufox_version.clone();
    camoufox::fetch_latest_camoufox_release(installed).await
}

#[tauri::command]
async fn install_or_update_camoufox(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CamoufoxReleaseInfo, String> {
    if state
        .camoufox_updating
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("Обновление движка Camoufox уже выполняется в фоне.".to_string());
    }
    let _guard = AtomicFlagReset(&state.camoufox_updating);

    stop_all_profiles_internal(&state).await;
    emit_running_profiles(&app, &state).await;
    // Wait for Windows to release all DLL handles (e.g. CoreMessagingXP.dll)
    tokio::time::sleep(Duration::from_millis(700)).await;

    push_log(&app, &state, "info", "Проверка последнего релиза Camoufox...").await;
    let installed = state.config.lock().await.installed_camoufox_version.clone();
    let release = camoufox::fetch_latest_camoufox_release(installed).await?;
    let zip_url = release
        .zip_url
        .clone()
        .ok_or_else(|| "Не найден Windows x64 архив Camoufox в последнем релизе".to_string())?;

    push_log(
        &app,
        &state,
        "info",
        format!("Скачивание Camoufox {}...", release.tag_name),
    )
    .await;

    let app_handle = app.clone();
    camoufox::download_and_install_camoufox(&zip_url, move |progress| {
        let _ = app_handle.emit("camoufox-download-progress", &progress);
    })
    .await?;

    {
        let mut cfg = state.config.lock().await;
        cfg.installed_camoufox_version = Some(release.tag_name.clone());
        let _ = save_config(&cfg);
    }

    push_log(
        &app,
        &state,
        "success",
        format!("Camoufox {} установлен!", release.tag_name),
    )
    .await;

    Ok(CamoufoxReleaseInfo {
        installed_version: Some(release.tag_name.clone()),
        update_available: false,
        ..release
    })
}

// ==================== ZapretOne Integration ====================

#[tauri::command]
async fn get_zapret_status(state: State<'_, AppState>) -> Result<ZapretStatusSnapshot, String> {
    // Non-blocking fast path: NEVER spawn warp-cli synchronously while holding zapret_status lock!
    let mut snap = state.zapret_status.lock().await.clone();
    if let Some((_, cached)) = state.cached_warp_status.lock().await.as_ref() {
        snap.warp_status = cached.clone();
    }
    Ok(snap)
}

#[tauri::command]
async fn connect_zapret(
    strategy: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ZapretStatusSnapshot, String> {
    let _op_guard = state.zapret_op_lock.lock().await;
    state.cancel_probe.store(false, Ordering::Relaxed);

    if !zapret::is_zapret_installed() {
        return Err("Zapret не установлен. Скачайте его в мастере настройки.".to_string());
    }
    if !cloudflare::is_cloudflare_installed() {
        return Err("Cloudflare One Client не установлен.".to_string());
    }

    let mut cfg = state.config.lock().await.clone();
    let available = zapret::list_strategies();
    let chosen = strategy
        .or_else(|| cfg.selected_strategy.clone())
        .or_else(|| available.first().cloned())
        .ok_or_else(|| "Не найдено стратегий (.bat) в папке zapret".to_string())?;

    cfg.selected_strategy = Some(chosen.clone());
    let _ = save_config(&cfg);
    *state.config.lock().await = cfg.clone();

    let use_proxy_mode = cfg.browser_only_zapret || cfg.cloudflare_mode == "proxy";

    // Instant extension-like fast path for Browser-Only (WARP SOCKS5) mode:
    // If the same strategy + local WARP SOCKS5 proxy tunnel are already warm & healthy,
    // simply flip warp_socks_active=true in <100ms with ZERO WireGuard re-handshakes or rate-limits!
    if use_proxy_mode {
        let same_mode = state.last_warp_mode.lock().await.as_deref() == Some("proxy");
        let same_strategy = state.last_zapret_strategy.lock().await.as_deref()
            == Some(chosen.as_str());
        if same_mode && same_strategy {
            let tunnel_warm = tokio::task::spawn_blocking(|| {
                zapret::is_service_running() && cloudflare::get_status() == WarpStatus::Connected
            })
            .await
            .unwrap_or(false);

            if tunnel_warm {
                state.warp_socks_active.store(true, Ordering::Relaxed);
                *state.cached_warp_status.lock().await = Some((Instant::now(), WarpStatus::Connected));
                let snap = {
                    let mut s = state.zapret_status.lock().await;
                    s.phase = ConnectionPhase::Connected;
                    s.active_strategy = Some(chosen.clone());
                    s.error_message = None;
                    s.warp_status = WarpStatus::Connected;
                    s.clone()
                };
                emit_zapret_status(&app, &state).await;
                push_log(
                    &app,
                    &state,
                    "success",
                    format!("ZapretOne активен (только браузер): {chosen} + WARP SOCKS5"),
                )
                .await;
                return Ok(snap);
            }
        }
    }

    {
        let mut s = state.zapret_status.lock().await;
        s.phase = ConnectionPhase::StartingZapret;
        s.active_strategy = Some(chosen.clone());
        s.error_message = None;
        s.latency_ms = None;
    }
    emit_zapret_status(&app, &state).await;
    push_log(&app, &state, "info", format!("Запуск Zapret ({chosen})...")).await;

    // start_zapret_service already stops the service if running — no redundant stop_zapret_internal!
    let strat_clone = chosen.clone();
    let cfg_clone = cfg.clone();
    let start_res = tokio::task::spawn_blocking(move || {
        zapret::start_zapret_service(&strat_clone, &cfg_clone)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?;

    if let Err(err) = start_res {
        *state.last_zapret_strategy.lock().await = None;
        push_log(&app, &state, "error", &err).await;
        {
            let mut s = state.zapret_status.lock().await;
            s.phase = ConnectionPhase::Error;
            s.error_message = Some(err.clone());
        }
        emit_zapret_status(&app, &state).await;
        return Err(err);
    }

    push_log(
        &app,
        &state,
        "info",
        "Служба Zapret запущена — подключение Cloudflare One…",
    )
    .await;
    // Brief settle window for WinDivert filter attachment (350ms instead of 1200ms)
    tokio::time::sleep(Duration::from_millis(350)).await;

    {
        let mut s = state.zapret_status.lock().await;
        s.phase = ConnectionPhase::ConnectingCloudflare;
    }
    emit_zapret_status(&app, &state).await;

    let cf_mode = if use_proxy_mode {
        "proxy".to_string()
    } else {
        cfg.cloudflare_mode.clone()
    };
    let already_configured = state
        .last_warp_mode
        .lock()
        .await
        .as_deref()
        == Some(cf_mode.as_str());
    let cf_mode_for_cache = cf_mode.clone();

    let cf_connect_res = tokio::task::spawn_blocking(move || {
        if already_configured {
            // Fast path: registration/mode/port already configured in this session — just connect!
            if let Ok(ok) = cloudflare::connect() {
                return Ok(ok);
            }
        }
        let _ = cloudflare::ensure_registered();
        let _ = cloudflare::set_mode(&cf_mode);
        if use_proxy_mode {
            let _ = cloudflare::set_proxy_port(40000);
        }
        cloudflare::connect()
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?;

    if let Err(err) = cf_connect_res {
        state.warp_socks_active.store(false, Ordering::Relaxed);
        *state.last_warp_mode.lock().await = None;
        *state.last_zapret_strategy.lock().await = None;
        push_log(
            &app,
            &state,
            "error",
            format!("Ошибка подключения Cloudflare One: {err}"),
        )
        .await;
        stop_zapret_internal(&state).await;
        {
            let mut s = state.zapret_status.lock().await;
            s.phase = ConnectionPhase::Error;
            s.error_message = Some(err.clone());
        }
        emit_zapret_status(&app, &state).await;
        return Err(err);
    }

    if let Err(err) = wait_for_warp_connected(15, &state.cancel_probe).await {
        state.warp_socks_active.store(false, Ordering::Relaxed);
        *state.last_warp_mode.lock().await = None;
        *state.last_zapret_strategy.lock().await = None;
        push_log(
            &app,
            &state,
            "error",
            format!("Cloudflare One не подключился: {err}"),
        )
        .await;
        let _ = tokio::join!(
            tokio::task::spawn_blocking(cloudflare::disconnect),
            stop_zapret_internal(&state)
        );
        {
            let mut s = state.zapret_status.lock().await;
            s.phase = ConnectionPhase::Error;
            s.error_message = Some(err.clone());
            s.warp_status = WarpStatus::Disconnected;
        }
        *state.cached_warp_status.lock().await = Some((Instant::now(), WarpStatus::Disconnected));
        emit_zapret_status(&app, &state).await;
        return Err(err);
    }

    // Remember configured mode & strategy so subsequent ON/OFF toggles are instant!
    *state.last_warp_mode.lock().await = Some(cf_mode_for_cache);
    *state.last_zapret_strategy.lock().await = Some(chosen.clone());
    // Activate live local SOCKS5 routing for all open RocketOne browser profiles (zero restart needed!)
    state.warp_socks_active.store(use_proxy_mode, Ordering::Relaxed);
    *state.cached_warp_status.lock().await = Some((Instant::now(), WarpStatus::Connected));

    push_log(
        &app,
        &state,
        "success",
        if use_proxy_mode {
            format!("ZapretOne активен (только браузер): {chosen} + WARP SOCKS5")
        } else {
            format!("ZapretOne активен (весь ПК): {chosen} + Cloudflare One")
        },
    )
    .await;

    // Emit Connected IMMEDIATELY so the UI never stalls 3-5s waiting for measure_connectivity!
    let snap = {
        let mut s = state.zapret_status.lock().await;
        s.phase = ConnectionPhase::Connected;
        s.active_strategy = Some(chosen);
        s.latency_ms = None;
        s.error_message = None;
        s.warp_status = WarpStatus::Connected;
        s.clone()
    };
    emit_zapret_status(&app, &state).await;

    // Measure connectivity latency asynchronously in the background
    let app_bg = app.clone();
    let test_url_bg = cfg.test_url.clone();
    tauri::async_runtime::spawn(async move {
        if let Ok(ms) = measure_connectivity(&test_url_bg).await {
            if let Some(st) = app_bg.try_state::<AppState>() {
                let mut s = st.zapret_status.lock().await;
                if s.phase == ConnectionPhase::Connected {
                    s.latency_ms = Some(ms);
                    let updated = s.clone();
                    drop(s);
                    let _ = app_bg.emit("zapret-status-changed", &updated);
                }
            }
        }
    });

    Ok(snap)
}

#[tauri::command]
async fn disconnect_zapret(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ZapretStatusSnapshot, String> {
    let _op_guard = state.zapret_op_lock.lock().await;
    state.cancel_probe.store(true, Ordering::Relaxed);
    state.warp_socks_active.store(false, Ordering::Relaxed);

    let cfg = state.config.lock().await.clone();
    let use_proxy_mode = cfg.browser_only_zapret || cfg.cloudflare_mode == "proxy";
    let was_proxy_mode = state.last_warp_mode.lock().await.as_deref() == Some("proxy");

    // In Browser-Only (WARP SOCKS5) mode, WARP does NOT route any system traffic (only 127.0.0.1:40000).
    // Flipping warp_socks_active=false instantly returns all browser traffic to direct without tearing down
    // the WireGuard tunnel (eliminates Cloudflare's rapid-handshake rate-limit & makes ON/OFF instant!).
    // Full teardown still runs automatically when RocketOne exits or when switching to system-wide mode.
    if use_proxy_mode && was_proxy_mode {
        let snap = {
            let mut s = state.zapret_status.lock().await;
            s.phase = ConnectionPhase::Disconnected;
            s.active_strategy = None;
            s.latency_ms = None;
            s.error_message = None;
            s.clone()
        };
        emit_zapret_status(&app, &state).await;
        push_log(&app, &state, "info", "ZapretOne отключён (трафик браузера напрямую)").await;
        return Ok(snap);
    }

    {
        let mut s = state.zapret_status.lock().await;
        s.phase = ConnectionPhase::Disconnecting;
    }
    emit_zapret_status(&app, &state).await;

    // System-wide mode: disconnect WARP and stop Zapret service in parallel
    let cf_installed = cloudflare::is_cloudflare_installed();
    let (_, _) = tokio::join!(
        async {
            if cf_installed {
                let _ = tokio::task::spawn_blocking(cloudflare::disconnect).await;
            }
        },
        stop_zapret_internal(&state)
    );

    *state.last_zapret_strategy.lock().await = None;
    *state.cached_warp_status.lock().await = Some((Instant::now(), WarpStatus::Disconnected));
    let snap = {
        let mut s = state.zapret_status.lock().await;
        s.phase = ConnectionPhase::Disconnected;
        s.active_strategy = None;
        s.latency_ms = None;
        s.error_message = None;
        s.warp_status = WarpStatus::Disconnected;
        s.clone()
    };
    emit_zapret_status(&app, &state).await;
    push_log(&app, &state, "info", "ZapretOne отключён").await;
    Ok(snap)
}

#[tauri::command]
async fn cancel_probe(state: State<'_, AppState>) -> Result<(), String> {
    state.cancel_probe.store(true, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
async fn auto_probe_strategies(
    stop_on_first: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<ProbeResult>, String> {
    state.cancel_probe.store(false, Ordering::Relaxed);
    if !zapret::is_zapret_installed() || !cloudflare::is_cloudflare_installed() {
        return Err("Сначала установите Zapret и Cloudflare One Client".to_string());
    }
    let strategies = zapret::list_strategies();
    if strategies.is_empty() {
        return Err("Список стратегий пуст".to_string());
    }

    let mut cfg = state.config.lock().await.clone();
    {
        let mut s = state.zapret_status.lock().await;
        s.phase = ConnectionPhase::Probing;
        s.error_message = None;
    }
    emit_zapret_status(&app, &state).await;

    let _ = cloudflare::ensure_registered();
    let _ = cloudflare::set_mode(&cfg.cloudflare_mode);

    let mut results = Vec::new();
    let total = strategies.len();

    for (idx, strat) in strategies.iter().enumerate() {
        if state.cancel_probe.load(Ordering::Relaxed) {
            break;
        }
        let _ = app.emit(
            "probe-progress",
            &ProbeProgressPayload {
                current_index: idx + 1,
                total,
                current_strategy: strat.clone(),
                results: results.clone(),
            },
        );

        let _ = cloudflare::disconnect();
        stop_zapret_internal(&state).await;
        tokio::time::sleep(Duration::from_millis(350)).await;

        let strat_c = strat.clone();
        let cfg_c = cfg.clone();
        let svc_ok = tokio::task::spawn_blocking(move || {
            zapret::start_zapret_service(&strat_c, &cfg_c)
        })
        .await
        .ok()
        .and_then(|r| r.ok())
        .is_some();
        if !svc_ok {
            results.push(ProbeResult {
                strategy: strat.clone(),
                success: false,
                latency_ms: None,
                error: Some("Ошибка запуска службы Zapret".to_string()),
            });
            continue;
        }
        tokio::time::sleep(Duration::from_millis(1200)).await;

        let _ = cloudflare::connect();
        let probe = match wait_for_warp_connected(9, &state.cancel_probe).await {
            Ok(()) => match measure_connectivity(&cfg.test_url).await {
                Ok(ms) => ProbeResult {
                    strategy: strat.clone(),
                    success: true,
                    latency_ms: Some(ms),
                    error: None,
                },
                Err(err) => ProbeResult {
                    strategy: strat.clone(),
                    success: false,
                    latency_ms: None,
                    error: Some(err),
                },
            },
            Err(err) => ProbeResult {
                strategy: strat.clone(),
                success: false,
                latency_ms: None,
                error: Some(err),
            },
        };

        let ok = probe.success;
        let ms = probe.latency_ms;
        results.push(probe);

        if ok && stop_on_first {
            cfg.selected_strategy = Some(strat.clone());
            let _ = save_config(&cfg);
            *state.config.lock().await = cfg.clone();

            let mut s = state.zapret_status.lock().await;
            s.phase = ConnectionPhase::Connected;
            s.active_strategy = Some(strat.clone());
            s.latency_ms = ms;
            s.warp_status = WarpStatus::Connected;
            drop(s);
            emit_zapret_status(&app, &state).await;
            return Ok(results);
        }
    }

    let _ = cloudflare::disconnect();
    stop_zapret_internal(&state).await;
    {
        let mut s = state.zapret_status.lock().await;
        s.phase = ConnectionPhase::Disconnected;
        s.active_strategy = None;
        s.warp_status = cloudflare::get_status();
    }
    emit_zapret_status(&app, &state).await;
    Ok(results)
}

#[tauri::command]
async fn check_zapret_update(state: State<'_, AppState>) -> Result<ZapretReleaseInfo, String> {
    let installed = state.config.lock().await.installed_zapret_version.clone();
    zapret::fetch_latest_release(installed).await
}

#[tauri::command]
async fn install_or_update_zapret(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ZapretReleaseInfo, String> {
    if state
        .zapret_updating
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("Обновление ядра Zapret уже выполняется в фоне.".to_string());
    }
    let _guard = AtomicFlagReset(&state.zapret_updating);

    let installed = state.config.lock().await.installed_zapret_version.clone();
    let release = zapret::fetch_latest_release(installed).await?;
    let zip_url = release
        .zip_url
        .clone()
        .ok_or_else(|| "ZIP-архив Zapret не найден".to_string())?;

    stop_zapret_internal(&state).await;
    let app_handle = app.clone();
    zapret::download_and_install_zapret(&zip_url, move |pct| {
        let _ = app_handle.emit("zapret-download-progress", pct);
    })
    .await?;

    {
        let mut cfg = state.config.lock().await;
        cfg.installed_zapret_version = Some(release.tag_name.clone());
        if cfg.selected_strategy.is_none() {
            cfg.selected_strategy = zapret::list_strategies().first().cloned();
        }
        let _ = save_config(&cfg);
    }

    push_log(
        &app,
        &state,
        "success",
        format!("Zapret {} установлен!", release.tag_name),
    )
    .await;

    Ok(ZapretReleaseInfo {
        installed_version: Some(release.tag_name.clone()),
        update_available: false,
        has_backup: zapret::has_backup(),
        ..release
    })
}

#[tauri::command]
async fn rollback_zapret_version(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let _ = cloudflare::disconnect();
    stop_zapret_internal(&state).await;
    zapret::rollback_zapret()?;
    push_log(&app, &state, "success", "Выполнен откат Zapret").await;
    Ok(())
}

#[tauri::command]
async fn install_cloudflare(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let res = cloudflare::install_cloudflare_client().await;
    if let Ok(msg) = &res {
        push_log(&app, &state, "success", msg).await;
        let _ = cloudflare::ensure_registered();
        let _ = cloudflare::set_mode("warp");
    }
    res
}

// ==================== App Self-Updater ====================

#[tauri::command]
async fn get_app_version() -> String {
    app_updater::CURRENT_VERSION.to_string()
}

#[tauri::command]
async fn check_app_update() -> Result<AppReleaseInfo, String> {
    app_updater::fetch_latest_app_release().await
}

#[tauri::command]
async fn install_app_update(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if state
        .app_updating
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("Обновление RocketOne уже скачивается в фоне.".to_string());
    }
    let _guard = AtomicFlagReset(&state.app_updating);

    let release = app_updater::fetch_latest_app_release().await?;
    let installer_url = release
        .installer_url
        .ok_or_else(|| "В релизе RocketOne не найден установщик".to_string())?;

    let app_handle = app.clone();
    let installer_path = app_updater::download_app_installer(&installer_url, move |pct| {
        let _ = app_handle.emit("app-download-progress", pct);
    })
    .await?;

    stop_all_profiles_internal(&state).await;
    if cloudflare::is_cloudflare_installed() {
        let _ = cloudflare::disconnect();
    }
    stop_zapret_internal(&state).await;

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;

        let current_exe = std::env::current_exe()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| r"C:\Program Files\RocketOne\rocket-one.exe".to_string());
        let inst = installer_path.to_string_lossy().replace('\'', "''");
        let exe_escaped = current_exe.replace('\'', "''");

        // Run NSIS installer completely silently (/S) in the background, flush Windows icon cache,
        // delete temp setup, and relaunch RocketOne automatically — zero wizard popups!
        let ps_script = format!(
            "Start-Sleep -Milliseconds 800; \
             Start-Process -FilePath '{inst}' -ArgumentList '/S' -Wait -WindowStyle Hidden; \
             Remove-Item -LiteralPath '{inst}' -Force -ErrorAction SilentlyContinue; \
             Start-Process -FilePath 'ie4uinit.exe' -ArgumentList '-show' -WindowStyle Hidden -ErrorAction SilentlyContinue; \
             Start-Sleep -Milliseconds 400; \
             if (Test-Path '{exe_escaped}') {{ Start-Process -FilePath '{exe_escaped}' }}"
        );

        std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-WindowStyle",
                "Hidden",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &ps_script,
            ])
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .spawn()
            .map_err(|e| format!("Не удалось запустить тихое обновление: {e}"))?;

        app.exit(0);
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = installer_path;
        Err("Самообновление поддерживается только на Windows".to_string())
    }
}

#[tauri::command]
fn window_minimize(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        win.minimize().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn window_toggle_maximize(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        if win.is_maximized().unwrap_or(false) {
            win.unmaximize().map_err(|e| e.to_string())?;
        } else {
            win.maximize().map_err(|e| e.to_string())?;
        }
        sync_active_overlay(app.clone());
    }
    Ok(())
}

#[tauri::command]
fn window_close(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        win.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn window_start_dragging(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        win.start_dragging().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn get_startup_flags(state: State<'_, AppState>) -> (bool, bool) {
    (
        state.started_in_background.load(Ordering::Relaxed),
        state.boot_launch_started.load(Ordering::Relaxed),
    )
}

#[tauri::command]
async fn get_automations(state: State<'_, AppState>) -> Result<Vec<AutomationScenario>, String> {
    Ok(state.automations.lock().await.clone())
}

#[tauri::command]
async fn save_automation(
    mut scenario: AutomationScenario,
    state: State<'_, AppState>,
) -> Result<Vec<AutomationScenario>, String> {
    if scenario.id.trim().is_empty() {
        scenario.id = format!("auto_{}", Local::now().timestamp_millis());
    }
    if scenario.name.trim().is_empty() {
        scenario.name = "Новый сценарий".to_string();
    }
    scenario.repeat_count = scenario.repeat_count.clamp(1, 100);
    scenario.updated_at = Local::now().format("%d.%m.%Y %H:%M").to_string();

    let mut list = state.automations.lock().await;
    if let Some(existing) = list.iter_mut().find(|s| s.id == scenario.id) {
        *existing = scenario;
    } else {
        list.insert(0, scenario);
    }
    save_automations(&list)?;
    Ok(list.clone())
}

#[tauri::command]
async fn delete_automation(
    scenario_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<AutomationScenario>, String> {
    let mut list = state.automations.lock().await;
    list.retain(|s| s.id != scenario_id);
    save_automations(&list)?;
    Ok(list.clone())
}

#[tauri::command]
async fn cancel_automation(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    state.automation_bridge.cancel_all().await;
    push_log(&app, &state, "warn", "Автоматизация остановлена пользователем").await;
    Ok(())
}

#[tauri::command]
async fn start_automation_recording(
    profile_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let target_pid = if profile_id.trim().is_empty() {
        "__default__".to_string()
    } else {
        profile_id
    };
    {
        let running = state.running_profiles.lock().await;
        if !running.contains_key(&target_pid) {
            return Err(
                "Сначала откройте выбранный профиль (или «Без профиля»), затем нажмите «Записать»"
                    .to_string(),
            );
        }
    }
    state
        .automation_bridge
        .set_recording(Some(target_pid.clone()))
        .await;
    push_log(
        &app,
        &state,
        "info",
        format!("Включена запись действий для профиля {target_pid}"),
    )
    .await;
    Ok(())
}

#[tauri::command]
async fn stop_automation_recording(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.automation_bridge.set_recording(None).await;
    push_log(&app, &state, "info", "Запись действий остановлена").await;
    Ok(())
}

fn describe_automation_step(step: &automation::AutomationStep) -> String {
    let dynamic = match step.kind.as_str() {
        "goto" => format!("Открыть {}", step.url.trim()),
        "wait" => format!("Пауза {} мс", step.ms),
        "waitRandom" => format!(
            "Случайная пауза {}–{} с",
            (step.min_ms / 1000).max(1),
            (step.max_ms.max(step.min_ms) / 1000).max(1)
        ),
        "humanScroll" => format!(
            "Плавное чтение {}–{} с",
            (step.min_ms / 1000).max(3),
            (step.max_ms.max(step.min_ms) / 1000).max(5)
        ),
        "clickRandomLink" => "Клик по случайной внутренней ссылке".to_string(),
        "waitFor" => format!("Ждать «{}»", step.selector.trim()),
        "click" => format!("Клик по «{}»", step.selector.trim()),
        "type" => {
            let preview: String = step.text.chars().take(28).collect();
            format!("Ввод «{preview}» в {}", step.selector.trim())
        }
        "scroll" => match step.scroll_mode.as_str() {
            "up" => format!("Прокрутка вверх на {} px", step.pixels),
            "bottom" => "Прокрутка в конец страницы".to_string(),
            "top" => "Прокрутка в начало страницы".to_string(),
            "toElement" => format!("Прокрутка к «{}»", step.selector.trim()),
            _ => format!("Прокрутка вниз на {} px", step.pixels),
        },
        "key" => format!("Нажать клавишу {}", step.key),
        _ => step.kind.clone(),
    };
    if !step.label.trim().is_empty() {
        format!("{} — {}", step.label.trim(), dynamic)
    } else {
        dynamic
    }
}

async fn run_automation_internal(scenario_id: String, app: AppHandle) -> Result<(), String> {
    let Some(state) = app.try_state::<AppState>() else {
        return Err("AppState недоступен".to_string());
    };
    let scenario = {
        let list = state.automations.lock().await;
        list.iter()
            .find(|s| s.id == scenario_id)
            .cloned()
            .ok_or_else(|| "Сценарий не найден".to_string())?
    };

    if scenario.steps.is_empty() {
        return Err("В сценарии нет ни одного шага".to_string());
    }

    // Build target profile list: either batch target_profile_ids or single target_profile_id
    let raw_targets: Vec<String> = if !scenario.target_profile_ids.is_empty() {
        scenario.target_profile_ids.clone()
    } else {
        let single = if scenario.target_profile_id.trim().is_empty() {
            "__default__".to_string()
        } else {
            scenario.target_profile_id.clone()
        };
        vec![single]
    };

    let (active_targets, profile_names): (Vec<String>, HashMap<String, String>) = {
        let running = state.running_profiles.lock().await;
        let profiles = state.profiles.lock().await;
        let mut names = HashMap::new();
        names.insert("__default__".to_string(), "Без профиля".to_string());
        for p in profiles.iter() {
            names.insert(p.id.clone(), p.name.clone());
        }
        let open: Vec<String> = raw_targets
            .into_iter()
            .filter(|pid| running.contains_key(pid))
            .collect();
        (open, names)
    };

    if active_targets.is_empty() {
        return Err(
            "Сначала откройте выбранный профиль (или профили из пакета), затем нажмите «Запустить»"
                .to_string(),
        );
    }

    let bridge = state.automation_bridge.clone();
    if bridge
        .is_running
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(
            "Уже выполняется другой сценарий. Остановите его перед запуском нового".to_string(),
        );
    }
    bridge.cancel_flag.store(false, Ordering::SeqCst);

    let csv_rows = parse_variables_csv(&scenario.variables_csv);
    let target_count = active_targets.len();

    push_log(
        &app,
        &state,
        "info",
        format!(
            "Запуск сценария «{}» (профилей: {}, шагов: {}, повторов: {})",
            scenario.name,
            target_count,
            scenario.steps.len(),
            scenario.repeat_count.max(1)
        ),
    )
    .await;

    let app_clone = app.clone();
    tauri::async_runtime::spawn(async move {
        let total_repeats = scenario.repeat_count.clamp(1, 100);
        let total_steps = scenario.steps.len();
        let mut final_status = "done".to_string();
        let mut final_msg = format!(
            "Сценарий «{}» выполнен ({} из {} шагов)",
            scenario.name, total_steps, total_steps
        );
        let mut last_repeat = 1u32;
        let mut last_step_idx = 0usize;
        let mut last_label = String::new();
        let mut step_logs: Vec<AutomationStepLog> = Vec::new();
        let mut completed_count = 0usize;
        let mut global_run_idx: usize = 0;

        'outer: for (p_idx, target_pid) in active_targets.iter().enumerate() {
            let p_name = profile_names
                .get(target_pid)
                .cloned()
                .unwrap_or_else(|| target_pid.clone());
            let prefix = if target_count > 1 {
                format!("[{}] ", p_name)
            } else {
                String::new()
            };

            for rep in 1..=total_repeats {
                last_repeat = rep;
                let mut vars = if !csv_rows.is_empty() {
                    csv_rows[global_run_idx % csv_rows.len()].clone()
                } else {
                    HashMap::new()
                };
                vars.insert("profile".to_string(), p_name.clone());
                global_run_idx += 1;

                for (idx, raw_step) in scenario.steps.iter().enumerate() {
                    if bridge.cancel_flag.load(Ordering::Relaxed) {
                        final_status = "cancelled".to_string();
                        final_msg = format!(
                            "Остановлено пользователем (выполнено шагов: {completed_count})"
                        );
                        break 'outer;
                    }

                    let step = substitute_step_vars(raw_step, &vars);
                    last_step_idx = idx;
                    let step_label = format!("{}{}", prefix, describe_automation_step(&step));
                    last_label = step_label.clone();
                    let step_started = Instant::now();

                    step_logs.push(AutomationStepLog {
                        step_index: idx,
                        repeat: rep,
                        step_label: step_label.clone(),
                        status: "running".to_string(),
                        detail: "Выполняется…".to_string(),
                        duration_ms: 0,
                    });

                    let _ = app_clone.emit(
                        "automation-progress",
                        &AutomationProgress {
                            scenario_id: scenario.id.clone(),
                            running: true,
                            current_repeat: rep,
                            total_repeats,
                            current_step_index: idx,
                            total_steps,
                            step_label: step_label.clone(),
                            status: "running".to_string(),
                            message: if target_count > 1 {
                                format!(
                                    "Профиль {}/{} ({}) — шаг {}/{}",
                                    p_idx + 1,
                                    target_count,
                                    p_name,
                                    idx + 1,
                                    total_steps
                                )
                            } else {
                                format!("Выполняется шаг {} из {}...", idx + 1, total_steps)
                            },
                            step_logs: step_logs.clone(),
                        },
                    );

                    if step.kind == "wait" || step.kind == "waitRandom" {
                        let target_ms = if step.kind == "waitRandom" {
                            let lo = step.min_ms.clamp(500, 120_000);
                            let hi = step.max_ms.max(lo).clamp(lo, 120_000);
                            rand::thread_rng().gen_range(lo..=hi)
                        } else {
                            step.ms.clamp(50, 120_000)
                        };
                        let mut remaining = target_ms;
                        while remaining > 0 {
                            if bridge.cancel_flag.load(Ordering::Relaxed) {
                                if let Some(last) = step_logs.last_mut() {
                                    last.status = "error".to_string();
                                    last.detail = "Прервано".to_string();
                                    last.duration_ms = step_started.elapsed().as_millis() as u64;
                                }
                                final_status = "cancelled".to_string();
                                final_msg = format!(
                                    "Остановлено пользователем (выполнено шагов: {completed_count})"
                                );
                                break 'outer;
                            }
                            let chunk = remaining.min(100);
                            tokio::time::sleep(Duration::from_millis(chunk)).await;
                            remaining -= chunk;
                        }
                        if let Some(last) = step_logs.last_mut() {
                            last.status = "ok".to_string();
                            last.detail = format!("Пауза {:.1} с завершена", (target_ms as f64) / 1000.0);
                            last.duration_ms = step_started.elapsed().as_millis() as u64;
                        }
                        completed_count += 1;
                        continue;
                    }

                    let timeout_ms = if step.kind == "waitFor" {
                        step.timeout_ms.clamp(2000, 30_000) + 4000
                    } else if step.kind == "humanScroll" {
                        step.max_ms.max(step.min_ms).clamp(5_000, 120_000) + 14_000
                    } else if step.kind == "type" && step.human_type {
                        ((step.text.chars().count() as u64) * 200 + 12_000).min(120_000)
                    } else {
                        15_000
                    };

                    match bridge.dispatch_step(target_pid, step, timeout_ms).await {
                        Ok(detail_msg) => {
                            let dur = step_started.elapsed().as_millis() as u64;
                            if let Some(last) = step_logs.last_mut() {
                                last.status = "ok".to_string();
                                last.detail = if detail_msg.is_empty() {
                                    "Выполнено".to_string()
                                } else {
                                    detail_msg
                                };
                                last.duration_ms = dur;
                            }
                            completed_count += 1;
                            tokio::time::sleep(Duration::from_millis(180)).await;
                        }
                        Err(err) => {
                            let dur = step_started.elapsed().as_millis() as u64;
                            if let Some(last) = step_logs.last_mut() {
                                last.status = "error".to_string();
                                last.detail = err.clone();
                                last.duration_ms = dur;
                            }
                            if bridge.cancel_flag.load(Ordering::Relaxed) {
                                final_status = "cancelled".to_string();
                                final_msg = format!(
                                    "Остановлено пользователем (выполнено шагов: {completed_count})"
                                );
                            } else {
                                final_status = "error".to_string();
                                final_msg =
                                    format!("Ошибка на шаге {} ({}): {}", idx + 1, step_label, err);
                            }
                            break 'outer;
                        }
                    }
                }
            }
        }

        if final_status == "done" {
            final_msg = if target_count > 1 {
                format!(
                    "Сценарий «{}» выполнен на {} профилях: {} шагов",
                    scenario.name, target_count, completed_count
                )
            } else {
                format!(
                    "Сценарий «{}» успешно выполнен: {} шагов за {} повторов",
                    scenario.name, completed_count, total_repeats
                )
            };
        }

        bridge.is_running.store(false, Ordering::SeqCst);
        let _ = app_clone.emit(
            "automation-progress",
            &AutomationProgress {
                scenario_id: scenario.id.clone(),
                running: false,
                current_repeat: last_repeat,
                total_repeats,
                current_step_index: last_step_idx,
                total_steps,
                step_label: last_label,
                status: final_status.clone(),
                message: final_msg.clone(),
                step_logs,
            },
        );

        if let Some(st) = app_clone.try_state::<AppState>() {
            let lvl = match final_status.as_str() {
                "done" => "success",
                "cancelled" => "warn",
                _ => "error",
            };
            push_log(&app_clone, &st, lvl, final_msg).await;
        }
    });

    Ok(())
}

#[tauri::command]
async fn run_automation(scenario_id: String, app: AppHandle) -> Result<(), String> {
    run_automation_internal(scenario_id, app).await
}

// ==================== Power Tools: Proxy Geo-Check, Bookmarks/Cookies, Extensions ====================

#[tauri::command]
async fn check_proxy_geo(proxy_url: String) -> ProxyCheckResult {
    power_tools::check_proxy_geo(&proxy_url).await
}

#[tauri::command]
async fn import_chrome_bookmarks(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let (source_name, imported) = tokio::task::spawn_blocking(power_tools::read_chrome_bookmarks)
        .await
        .map_err(|e| format!("Task join error: {e}"))??;

    let mut cfg = state.config.lock().await;
    let mut added = 0usize;
    for tile in imported {
        if !cfg
            .speed_dial_tiles
            .iter()
            .any(|t| t.url.eq_ignore_ascii_case(&tile.url))
        {
            cfg.speed_dial_tiles.push(tile);
            added += 1;
        }
    }
    save_config(&cfg)?;
    drop(cfg);

    let msg = format!(
        "Импортировано закладок из {source_name}: {added} (доступны на новой вкладке)"
    );
    push_log(&app, &state, "success", &msg).await;
    Ok(msg)
}

#[tauri::command]
async fn import_profile_cookies(
    profile_id: String,
    raw_cookies: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<usize, String> {
    let pid_c = profile_id.clone();
    let count = tokio::task::spawn_blocking(move || {
        power_tools::stage_cookies_for_import(&pid_c, &raw_cookies)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))??;

    push_log(
        &app,
        &state,
        "success",
        format!(
            "Подготовлено к импорту {count} кук для профиля (применятся при следующем открытии)"
        ),
    )
    .await;
    Ok(count)
}

#[tauri::command]
async fn export_profile_cookies(profile_id: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || power_tools::read_exported_cookies(&profile_id))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
async fn list_extensions_catalog() -> Vec<CatalogExtension> {
    tokio::task::spawn_blocking(power_tools::list_extensions_catalog)
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn install_catalog_extension(
    slug: String,
    profile_id: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let msg = power_tools::install_catalog_extension(&slug, profile_id.as_deref()).await?;
    push_log(&app, &state, "success", &msg).await;
    Ok(msg)
}

#[tauri::command]
async fn uninstall_catalog_extension(
    slug: String,
    profile_id: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let msg = tokio::task::spawn_blocking(move || {
        power_tools::uninstall_catalog_extension(&slug, profile_id.as_deref())
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))??;
    push_log(&app, &state, "info", &msg).await;
    Ok(msg)
}

// ==================== v0.7.0: Proxy Manager, Bulk Create, Zip Backup, Action Synchronizer ====================

#[tauri::command]
async fn get_proxies(state: State<'_, AppState>) -> Result<Vec<SavedProxy>, String> {
    Ok(state.proxies.lock().await.clone())
}

#[tauri::command]
async fn add_proxies_bulk(
    raw_lines: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<SavedProxy>, String> {
    let parsed = power_tools::parse_bulk_proxies(&raw_lines);
    if parsed.is_empty() {
        return Err("Не найдено ни одной валидной строки прокси.".to_string());
    }
    let mut added_count = 0usize;
    let updated = {
        let mut list = state.proxies.lock().await;
        for px in parsed {
            if !list.iter().any(|existing| existing.url == px.url) {
                list.push(px);
                added_count += 1;
            }
        }
        power_tools::save_proxies(&list)?;
        list.clone()
    };
    push_log(
        &app,
        &state,
        "success",
        format!("В менеджер прокси добавлено: {added_count}"),
    )
    .await;
    Ok(updated)
}

#[tauri::command]
async fn delete_proxy(
    proxy_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<SavedProxy>, String> {
    let mut list = state.proxies.lock().await;
    list.retain(|p| p.id != proxy_id);
    power_tools::save_proxies(&list)?;
    Ok(list.clone())
}

#[tauri::command]
async fn check_saved_proxy(
    proxy_id: String,
    state: State<'_, AppState>,
) -> Result<SavedProxy, String> {
    let url = {
        let list = state.proxies.lock().await;
        list.iter()
            .find(|p| p.id == proxy_id)
            .map(|p| p.url.clone())
            .ok_or_else(|| "Прокси не найден".to_string())?
    };
    let res = power_tools::check_proxy_geo(&url).await;
    let mut list = state.proxies.lock().await;
    let target = list
        .iter_mut()
        .find(|p| p.id == proxy_id)
        .ok_or_else(|| "Прокси не найден".to_string())?;
    power_tools::apply_check_to_proxy(target, &res);
    let updated = target.clone();
    power_tools::save_proxies(&list)?;
    Ok(updated)
}

#[tauri::command]
async fn check_all_proxies(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<SavedProxy>, String> {
    let items: Vec<(String, String)> = {
        let list = state.proxies.lock().await;
        list.iter().map(|p| (p.id.clone(), p.url.clone())).collect()
    };
    if items.is_empty() {
        return Ok(Vec::new());
    }

    let checks = futures_util::future::join_all(items.into_iter().map(|(id, url)| async move {
        let res = power_tools::check_proxy_geo(&url).await;
        (id, res)
    }))
    .await;

    let mut ok_count = 0usize;
    let updated = {
        let mut list = state.proxies.lock().await;
        for (id, res) in checks {
            if res.ok {
                ok_count += 1;
            }
            if let Some(px) = list.iter_mut().find(|p| p.id == id) {
                power_tools::apply_check_to_proxy(px, &res);
            }
        }
        power_tools::save_proxies(&list)?;
        list.clone()
    };

    push_log(
        &app,
        &state,
        "info",
        format!("Проверка прокси завершена: рабочих {ok_count} из {}", updated.len()),
    )
    .await;
    Ok(updated)
}

#[tauri::command]
async fn bulk_create_profiles(
    prefix: String,
    count: u32,
    os_preset: String,
    tag: String,
    tag_color: String,
    assign_free_proxies: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<BrowserProfile>, String> {
    let qty = count.clamp(1, 20) as usize;
    let base_name = if prefix.trim().is_empty() {
        "Аккаунт"
    } else {
        prefix.trim()
    };
    let clean_tag = if tag.trim().is_empty() {
        "Ферма".to_string()
    } else {
        tag.trim().to_string()
    };

    let mut profiles = state.profiles.lock().await;
    let proxies_snapshot = state.proxies.lock().await.clone();

    let mut used_urls: std::collections::HashSet<String> = profiles
        .iter()
        .filter(|p| p.network_mode == "custom" && !p.custom_proxy.trim().is_empty())
        .map(|p| p.custom_proxy.trim().to_string())
        .collect();

    let mut free_proxies: Vec<SavedProxy> = if assign_free_proxies {
        proxies_snapshot
            .into_iter()
            .filter(|px| px.status != "error" && !used_urls.contains(px.url.trim()))
            .collect()
    } else {
        Vec::new()
    };
    // Prefer verified "ok" proxies first
    free_proxies.sort_by_key(|px| if px.status == "ok" { 0 } else { 1 });

    let existing_count = profiles.len();
    let mut created = Vec::with_capacity(qty);
    let mut assigned_proxies = 0usize;

    for i in 0..qty {
        let id = format!("prof-{:x}", rand::thread_rng().gen::<u64>());
        let mut fp = camoufox::generate_fingerprint(&os_preset);
        let mut network_mode = "zapretone".to_string();
        let mut custom_proxy = String::new();

        if assign_free_proxies {
            if let Some(px) = free_proxies.get(i) {
                network_mode = "custom".to_string();
                custom_proxy = px.url.clone();
                used_urls.insert(px.url.clone());
                assigned_proxies += 1;
                if let Some(tz) = &px.timezone {
                    if !tz.trim().is_empty() {
                        fp.timezone = tz.clone();
                    }
                }
                if let Some(lang) = &px.language {
                    if !lang.trim().is_empty() {
                        fp.language = lang.clone();
                    }
                }
                fp.geo_latitude = px.lat;
                fp.geo_longitude = px.lon;
                fp.webrtc_ip = px.ip.clone();
            }
        }

        let prof = BrowserProfile {
            id,
            name: format!("{base_name} #{}", existing_count + i + 1),
            tag: clean_tag.clone(),
            tag_color: tag_color.clone(),
            status: "new".to_string(),
            network_mode,
            custom_proxy,
            notes: String::new(),
            created_at: Local::now().format("%d.%m.%Y").to_string(),
            fingerprint: fp,
        };
        profiles.push(prof.clone());
        created.push(prof);
    }

    save_profiles(&profiles)?;
    drop(profiles);

    push_log(
        &app,
        &state,
        "success",
        if assign_free_proxies {
            format!("Массово создано профилей: {qty} (привязано свободных прокси: {assigned_proxies})")
        } else {
            format!("Массово создано профилей: {qty}")
        },
    )
    .await;
    Ok(created)
}

#[tauri::command]
async fn export_profile_zip(
    profile_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let profile = {
        let list = state.profiles.lock().await;
        list.iter()
            .find(|p| p.id == profile_id)
            .cloned()
            .ok_or_else(|| "Профиль не найден".to_string())?
    };
    let name = profile.name.clone();
    let zip_path = tokio::task::spawn_blocking(move || power_tools::export_profile_zip(&profile))
        .await
        .map_err(|e| format!("Task join error: {e}"))??;

    push_log(
        &app,
        &state,
        "success",
        format!("Бэкап профиля «{name}» сохранён: {zip_path}"),
    )
    .await;
    Ok(zip_path)
}

#[tauri::command]
async fn import_profile_zip(
    zip_path: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BrowserProfile, String> {
    let profile = tokio::task::spawn_blocking(move || power_tools::import_profile_zip(&zip_path))
        .await
        .map_err(|e| format!("Task join error: {e}"))??;

    {
        let mut list = state.profiles.lock().await;
        list.push(profile.clone());
        save_profiles(&list)?;
    }

    push_log(
        &app,
        &state,
        "success",
        format!("Импортирован профиль из бэкапа: «{}»", profile.name),
    )
    .await;
    Ok(profile)
}

#[tauri::command]
async fn start_action_sync(
    master_id: String,
    slave_ids: Vec<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let clean_slaves: Vec<String> = slave_ids
        .into_iter()
        .filter(|id| id != &master_id)
        .collect();
    if clean_slaves.is_empty() {
        return Err("Выберите хотя бы один ведомый профиль для синхронизации.".to_string());
    }
    state
        .automation_bridge
        .set_sync(Some(master_id.clone()), clean_slaves.clone())
        .await;
    push_log(
        &app,
        &state,
        "success",
        format!(
            "Синхронизатор действий запущен: ведущий + {} ведомых профилей",
            clean_slaves.len()
        ),
    )
    .await;
    Ok(())
}

#[tauri::command]
async fn stop_action_sync(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.automation_bridge.set_sync(None, Vec::new()).await;
    push_log(&app, &state, "info", "Синхронизатор действий остановлен").await;
    Ok(())
}

/// Background 60s watchdog for:
/// 1) Auto-Sleep hibernation of idle background profiles (saves 300-600 MB RAM per idle profile)
/// 2) Interval timer scheduler for Automation scenarios
fn spawn_power_background_loop(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut last_scheduled_run: HashMap<String, Instant> = HashMap::new();
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            let Some(state) = app.try_state::<AppState>() else {
                continue;
            };

            // 1. Auto-Sleep idle background profiles
            let sleep_mins = state.config.lock().await.profile_sleep_minutes;
            let auto_running = state.automation_bridge.is_running.load(Ordering::Relaxed);
            if sleep_mins > 0 && !auto_running {
                let active_id = state.active_embedded_profile.lock().await.clone();
                let threshold = Duration::from_secs((sleep_mins as u64) * 60);
                let mut to_sleep: Vec<(String, Option<usize>)> = Vec::new();
                {
                    let running = state.running_profiles.lock().await;
                    for (pid, rp) in running.iter() {
                        if active_id.as_deref() == Some(pid.as_str()) {
                            continue;
                        }
                        if rp.last_active_at.elapsed() >= threshold {
                            to_sleep.push((pid.clone(), rp.hwnd));
                        }
                    }
                }
                for (pid, hwnd_opt) in to_sleep {
                    let removed = state.running_profiles.lock().await.remove(&pid);
                    if let Some(mut rp) = removed {
                        if let Some(h) = hwnd_opt {
                            window_embed::hide_embedded(h);
                            window_embed::close_embedded(h);
                        }
                        let _ = tokio::task::spawn_blocking(move || {
                            // Give Gecko up to 2.5s to flush sessionstore.jsonlz4 cleanly before fallback kill
                            let deadline = Instant::now() + Duration::from_millis(2500);
                            while Instant::now() < deadline {
                                if let Ok(Some(_)) = rp.child.try_wait() {
                                    break;
                                }
                                std::thread::sleep(Duration::from_millis(100));
                            }
                            let _ = rp.child.kill();
                            let _ = rp.child.wait();
                            rp.proxy.stop();
                        })
                        .await;
                        emit_running_profiles(&app, &state).await;
                        push_log(
                            &app,
                            &state,
                            "info",
                            format!(
                                "Профиль усыплён после {sleep_mins} мин бездействия для экономии ОЗУ (вкладки сохранены)"
                            ),
                        )
                        .await;
                    }
                }
            }

            // 2. Automation interval scheduler
            if !state.automation_bridge.is_running.load(Ordering::Relaxed) {
                let due_id: Option<String> = {
                    let list = state.automations.lock().await;
                    let running = state.running_profiles.lock().await;
                    let mut found = None;
                    for sc in list.iter() {
                        if !sc.schedule_enabled || sc.schedule_minutes == 0 || sc.steps.is_empty() {
                            continue;
                        }
                        let interval = Duration::from_secs((sc.schedule_minutes.max(1) as u64) * 60);
                        let is_due = last_scheduled_run
                            .get(&sc.id)
                            .map(|t| t.elapsed() >= interval)
                            .unwrap_or(true);
                        if !is_due {
                            continue;
                        }
                        let has_open_target = if !sc.target_profile_ids.is_empty() {
                            sc.target_profile_ids.iter().any(|p| running.contains_key(p))
                        } else {
                            let pid = if sc.target_profile_id.trim().is_empty() {
                                "__default__"
                            } else {
                                sc.target_profile_id.as_str()
                            };
                            running.contains_key(pid)
                        };
                        if has_open_target {
                            found = Some(sc.id.clone());
                            break;
                        }
                    }
                    found
                };

                if let Some(sc_id) = due_id {
                    last_scheduled_run.insert(sc_id.clone(), Instant::now());
                    let _ = run_automation_internal(sc_id, app.clone()).await;
                }
            }
        }
    });
}

fn spawn_telemetry_loop(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let sys_shared = Arc::new(std::sync::Mutex::new(System::new()));
        loop {
            tokio::time::sleep(Duration::from_millis(2500)).await;
            let Some(state) = app.try_state::<AppState>() else {
                continue;
            };

            // Fast (~100ns) HWND liveness prune — always active
            let mut changed = false;
            let active_count = {
                let mut running = state.running_profiles.lock().await;
                let mut finished = Vec::new();
                for (id, rp) in running.iter_mut() {
                    if let Some(hwnd) = rp.hwnd {
                        if !window_embed::is_window_alive(hwnd) {
                            finished.push(id.clone());
                        }
                    } else if rp.launched_at.elapsed() > Duration::from_secs(20) {
                        finished.push(id.clone());
                    }
                }
                for id in finished {
                    if let Some(mut rp) = running.remove(&id) {
                        rp.proxy.stop();
                    }
                    changed = true;
                }
                running.len()
            };
            if changed {
                emit_running_profiles(&app, &state).await;
            }

            // Only scan all Windows processes & emit telemetry when user is actively viewing GX Control!
            if !state.telemetry_active.load(Ordering::Relaxed) {
                continue;
            }

            let sys_clone = sys_shared.clone();
            let (ram_used_gb, total_system_ram_gb, cpu_usage_percent) =
                tokio::task::spawn_blocking(move || {
                    let mut guard = sys_clone.lock().unwrap();
                    gx_control::sample_camoufox_resources(&mut guard)
                })
                .await
                .unwrap_or((0.0, 16.0, 0.0));

            let (upload_mbps, download_mbps) = state.bandwidth.take_throughput_mbps();

            let _ = app.emit(
                "gx-telemetry",
                &GxTelemetry {
                    ram_used_gb,
                    total_system_ram_gb,
                    cpu_usage_percent,
                    upload_mbps,
                    download_mbps,
                    active_profiles_count: active_count,
                },
            );
        }
    });
}

fn sync_active_overlay(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };
        let active_id = state.active_embedded_profile.lock().await.clone();
        let Some(pid) = active_id else {
            return;
        };
        let running = state.running_profiles.lock().await;
        let Some(hwnd) = running.get(&pid).and_then(|rp| rp.hwnd) else {
            return;
        };
        if let Some((_, sx, sy, w, h)) = get_main_viewport_rect(&app) {
            window_embed::resize_embedded(hwnd, sx, sy, w, h);
        } else {
            window_embed::hide_embedded(hwnd);
        }
    });
}

fn wake_and_launch_if_needed(app: AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    sync_active_overlay(app.clone());
    tauri::async_runtime::spawn(async move {
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };
        let _ = state.started_in_background.swap(false, Ordering::SeqCst);
        let has_running = !state.running_profiles.lock().await.is_empty();
        if !has_running && camoufox::is_camoufox_installed() {
            let target_pid = {
                let cfg = state.config.lock().await;
                let profiles = state.profiles.lock().await;
                match cfg.last_active_profile_id.as_deref() {
                    Some(id) if id == "__default__" || profiles.iter().any(|p| p.id == id) => {
                        id.to_string()
                    }
                    _ => "__default__".to_string(),
                }
            };
            let _ = launch_profile_internal(target_pid, app.clone()).await;
        }
    });
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "show", "Открыть RocketOne", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Выход (закрыть всё)", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("RocketOne Browser")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                wake_and_launch_if_needed(app.clone());
            }
            "quit" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
                let app_handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Some(state) = app_handle.try_state::<AppState>() {
                        stop_all_profiles_internal(&state).await;
                        let zapret_active =
                            state.zapret_status.lock().await.phase != ConnectionPhase::Disconnected;
                        if zapret_active {
                            let _ = tokio::task::spawn_blocking(cloudflare::disconnect).await;
                            stop_zapret_internal(&state).await;
                        }
                    }
                    app_handle.exit(0);
                });
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                wake_and_launch_if_needed(tray.app_handle().clone());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            wake_and_launch_if_needed(app.clone());
        }))
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::new())
        .setup(|app| {
            let start_in_background = std::env::args().any(|a| a == "--background");
            if let Some(state) = app.try_state::<AppState>() {
                state
                    .started_in_background
                    .store(start_in_background, Ordering::SeqCst);
            }

            // Restore last saved window geometry & maximized state BEFORE showing window (zero white flash!)
            if let Some(main_win) = app.get_webview_window("main") {
                if let Some(state) = app.try_state::<AppState>() {
                    #[cfg(target_os = "windows")]
                    if let Ok(h) = main_win.hwnd() {
                        state.cached_parent_hwnd.store(h.0 as usize, Ordering::Relaxed);
                    }
                    if let Ok(s) = main_win.scale_factor() {
                        state
                            .cached_scale_milli
                            .store((s * 1000.0).round() as u32, Ordering::Relaxed);
                    }
                    let saved =
                        tauri::async_runtime::block_on(async { state.config.lock().await.clone() });
                    if let (Some(w), Some(h)) = (saved.window_width, saved.window_height) {
                        if w >= 860 && h >= 580 && w <= 10000 && h <= 10000 {
                            let _ = main_win.set_size(PhysicalSize::new(w, h));
                        }
                    }
                    if let (Some(x), Some(y)) = (saved.window_x, saved.window_y) {
                        if x > -8000 && y > -8000 && x < 16000 && y < 16000 {
                            let _ = main_win.set_position(PhysicalPosition::new(x, y));
                        }
                    }
                    if saved.window_maximized {
                        let _ = main_win.maximize();
                    }
                }
                if !start_in_background {
                    let _ = main_win.show();
                    let _ = main_win.set_focus();
                }
            }

            // Only kill stray camoufox if an orphaned Mozilla window is actually present (0ms on clean start,
            // and never races with the newly launched profile!)
            if !window_embed::snapshot_mozilla_windows().is_empty() {
                camoufox::kill_stray_camoufox();
            }
            // Offload temp installer cleanup off the UI thread
            tauri::async_runtime::spawn_blocking(|| {
                for ext in ["exe", "msi"] {
                    let leftover =
                        std::env::temp_dir().join(format!("RocketOne_Update_Setup.{ext}"));
                    if leftover.exists() {
                        let _ = fs::remove_file(leftover);
                    }
                }
            });

            // Warm real Cloudflare status asynchronously in background without blocking startup
            let warp_app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let status = tokio::task::spawn_blocking(cloudflare::get_status)
                    .await
                    .unwrap_or(WarpStatus::Disconnected);
                if let Some(state) = warp_app.try_state::<AppState>() {
                    *state.cached_warp_status.lock().await =
                        Some((Instant::now(), status.clone()));
                    state.zapret_status.lock().await.warp_status = status;
                }
            });

            let _ = setup_tray(app);
            spawn_telemetry_loop(app.handle().clone());
            spawn_power_background_loop(app.handle().clone());
            speeddial_server::spawn_speeddial_server(app.handle().clone());

            // Parallel cold-start boost: start last active Camoufox profile right away while WebView2
            // is still initializing React (cuts cold start in half; skipped in --background tray mode)
            if !start_in_background && camoufox::is_camoufox_installed() {
                if let Some(state) = app.try_state::<AppState>() {
                    state.boot_launch_started.store(true, Ordering::SeqCst);
                }
                let boot_app = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let Some(state) = boot_app.try_state::<AppState>() else {
                        return;
                    };
                    let target_pid = {
                        let cfg = state.config.lock().await;
                        let profiles = state.profiles.lock().await;
                        match cfg.last_active_profile_id.as_deref() {
                            Some(id)
                                if id == "__default__"
                                    || profiles.iter().any(|p| p.id == id) =>
                            {
                                id.to_string()
                            }
                            _ => "__default__".to_string(),
                        }
                    };
                    let _ = launch_profile_internal(target_pid, boot_app.clone()).await;
                });
            }

            // Gentle 1500ms safety watchdog (pure Win32 lock-free check, zero UI-thread round-trips)
            let lock_app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_millis(1500)).await;
                    let Some(state) = lock_app.try_state::<AppState>() else {
                        continue;
                    };
                    let active_id = state.active_embedded_profile.lock().await.clone();
                    let Some(pid) = active_id else {
                        continue;
                    };
                    let hwnd = state
                        .running_profiles
                        .lock()
                        .await
                        .get(&pid)
                        .and_then(|rp| rp.hwnd);
                    let Some(hwnd) = hwnd else {
                        continue;
                    };
                    if let Some((parent_hwnd, x, y, w, h)) = get_main_viewport_rect(&lock_app) {
                        window_embed::enforce_monolithic_lock(hwnd, parent_hwnd, x, y, w, h);
                    } else {
                        window_embed::hide_embedded(hwnd);
                    }
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "profile-menu" {
                if let WindowEvent::Focused(false) = event {
                    if let Some(state) = window.app_handle().try_state::<AppState>() {
                        if let Ok(mut guard) = state.last_profile_menu_blur.lock() {
                            *guard = Some(Instant::now());
                        }
                    }
                    let _ = window.hide();
                }
                return;
            }
            if window.label() == "tab-context-menu" {
                if let WindowEvent::Focused(false) = event {
                    let _ = window.hide();
                }
                return;
            }
            match event {
                WindowEvent::ScaleFactorChanged { scale_factor, .. } => {
                    if let Some(state) = window.app_handle().try_state::<AppState>() {
                        state
                            .cached_scale_milli
                            .store((scale_factor * 1000.0).round() as u32, Ordering::Relaxed);
                    }
                    sync_active_overlay(window.app_handle().clone());
                }
                WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
                    for lbl in ["profile-menu", "tab-context-menu"] {
                        if let Some(menu) = window.app_handle().get_webview_window(lbl) {
                            let _ = menu.hide();
                        }
                    }
                    sync_active_overlay(window.app_handle().clone());

                    // Throttle geometry disk writes to at most once every 1.2s so dragging/resizing stays 60fps
                    let should_save = window
                        .app_handle()
                        .try_state::<AppState>()
                        .and_then(|st| st.last_geom_save.lock().ok().map(|mut g| {
                            let ok = g.map(|t| t.elapsed() >= Duration::from_millis(1200)).unwrap_or(true);
                            if ok {
                                *g = Some(Instant::now());
                            }
                            ok
                        }))
                        .unwrap_or(false);

                    if should_save && !window.is_minimized().unwrap_or(false) {
                        let is_max = window.is_maximized().unwrap_or(false);
                        let size = window.inner_size().ok();
                        let pos = window.outer_position().ok();
                        let app_save = window.app_handle().clone();
                        tauri::async_runtime::spawn(async move {
                            if let Some(state) = app_save.try_state::<AppState>() {
                                let mut cfg = state.config.lock().await;
                                let mut changed = cfg.window_maximized != is_max;
                                cfg.window_maximized = is_max;
                                if !is_max {
                                    if let Some(sz) = size {
                                        if sz.width >= 860 && sz.height >= 580 {
                                            if cfg.window_width != Some(sz.width)
                                                || cfg.window_height != Some(sz.height)
                                            {
                                                cfg.window_width = Some(sz.width);
                                                cfg.window_height = Some(sz.height);
                                                changed = true;
                                            }
                                        }
                                    }
                                    if let Some(p) = pos {
                                        if p.x > -8000 && p.y > -8000 {
                                            if cfg.window_x != Some(p.x) || cfg.window_y != Some(p.y)
                                            {
                                                cfg.window_x = Some(p.x);
                                                cfg.window_y = Some(p.y);
                                                changed = true;
                                            }
                                        }
                                    }
                                }
                                if changed {
                                    let _ = save_config(&cfg);
                                }
                            }
                        });
                    }
                }
                WindowEvent::CloseRequested { api, .. } => {
                    for lbl in ["profile-menu", "tab-context-menu"] {
                        if let Some(menu) = window.app_handle().get_webview_window(lbl) {
                            let _ = menu.hide();
                        }
                    }
                    // Save final window maximized/geometry state right before hiding/closing
                    if !window.is_minimized().unwrap_or(false) {
                        let is_max = window.is_maximized().unwrap_or(false);
                        let size = window.inner_size().ok();
                        let pos = window.outer_position().ok();
                        if let Some(state) = window.app_handle().try_state::<AppState>() {
                            tauri::async_runtime::block_on(async {
                                let mut cfg = state.config.lock().await;
                                cfg.window_maximized = is_max;
                                if !is_max {
                                    if let Some(sz) = size {
                                        if sz.width >= 860 && sz.height >= 580 {
                                            cfg.window_width = Some(sz.width);
                                            cfg.window_height = Some(sz.height);
                                        }
                                    }
                                    if let Some(p) = pos {
                                        if p.x > -8000 && p.y > -8000 {
                                            cfg.window_x = Some(p.x);
                                            cfg.window_y = Some(p.y);
                                        }
                                    }
                                }
                                let _ = save_config(&cfg);
                            });
                        }
                    }
                    let minimize = tauri::async_runtime::block_on(async {
                        if let Some(s) = window.app_handle().try_state::<AppState>() {
                            s.config.lock().await.minimize_to_tray
                        } else {
                            true
                        }
                    });
                    if minimize {
                        api.prevent_close();
                        let _ = window.hide();
                        if let Some(state) = window.app_handle().try_state::<AppState>() {
                            tauri::async_runtime::block_on(async {
                                let running = state.running_profiles.lock().await;
                                for rp in running.values() {
                                    if let Some(hwnd) = rp.hwnd {
                                        window_embed::hide_embedded(hwnd);
                                    }
                                }
                            });
                        }
                        window_embed::hide_all_mozilla_windows();
                    } else {
                        // Hide immediately (<5ms) so close feels instant, then clean up asynchronously!
                        api.prevent_close();
                        let _ = window.hide();
                        window_embed::hide_all_mozilla_windows();
                        for lbl in ["profile-menu", "tab-context-menu"] {
                            if let Some(menu) = window.app_handle().get_webview_window(lbl) {
                                let _ = menu.close();
                            }
                        }
                        let app_handle = window.app_handle().clone();
                        tauri::async_runtime::spawn(async move {
                            if let Some(state) = app_handle.try_state::<AppState>() {
                                stop_all_profiles_internal(&state).await;
                                let zapret_active = state.zapret_status.lock().await.phase
                                    != ConnectionPhase::Disconnected;
                                if zapret_active {
                                    let _ = tokio::task::spawn_blocking(cloudflare::disconnect)
                                        .await;
                                    stop_zapret_internal(&state).await;
                                }
                            }
                            app_handle.exit(0);
                        });
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            update_config,
            get_environment_status,
            get_logs,
            clear_logs,
            get_profiles,
            get_running_profiles,
            create_profile,
            update_profile,
            regenerate_profile_fingerprint,
            delete_profile,
            get_deleted_profiles,
            restore_profile,
            purge_deleted_profile,
            launch_profile,
            stop_profile,
            focus_embedded_profile,
            hide_all_embedded,
            get_active_browser,
            set_telemetry_active,
            toggle_profile_menu,
            profile_menu_action,
            open_tab_context_menu,
            tab_context_menu_action,
            check_camoufox_update,
            install_or_update_camoufox,
            get_zapret_status,
            connect_zapret,
            disconnect_zapret,
            cancel_probe,
            auto_probe_strategies,
            check_zapret_update,
            install_or_update_zapret,
            rollback_zapret_version,
            install_cloudflare,
            get_app_version,
            check_app_update,
            install_app_update,
            window_minimize,
            window_toggle_maximize,
            window_close,
            window_start_dragging,
            get_startup_flags,
            get_automations,
            save_automation,
            delete_automation,
            run_automation,
            cancel_automation,
            start_automation_recording,
            stop_automation_recording,
            check_proxy_geo,
            import_chrome_bookmarks,
            import_profile_cookies,
            export_profile_cookies,
            list_extensions_catalog,
            install_catalog_extension,
            uninstall_catalog_extension,
            get_proxies,
            add_proxies_bulk,
            delete_proxy,
            check_saved_proxy,
            check_all_proxies,
            bulk_create_profiles,
            export_profile_zip,
            import_profile_zip,
            start_action_sync,
            stop_action_sync,
        ])
        .run(tauri::generate_context!())
        .expect("error while running RocketOne");
}
