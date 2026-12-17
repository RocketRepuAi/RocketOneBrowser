use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileFingerprint {
    pub os_preset: String, // "windows" | "macos" | "linux"
    pub user_agent: String,
    pub platform: String,
    #[serde(default)]
    pub oscpu: String,
    pub screen_width: u32,
    pub screen_height: u32,
    pub cpu_cores: u32,
    #[serde(default = "default_device_memory")]
    pub device_memory: u8,
    #[serde(default = "default_dpr")]
    pub device_pixel_ratio: f64,
    pub timezone: String,
    pub language: String,
    pub webgl_vendor: String,
    pub webgl_renderer: String,
    pub canvas_offset: i32,
    #[serde(default)]
    pub geo_latitude: Option<f64>,
    #[serde(default)]
    pub geo_longitude: Option<f64>,
    #[serde(default)]
    pub webrtc_ip: Option<String>,
    #[serde(default)]
    pub custom_user_agent: bool,
}

fn default_device_memory() -> u8 {
    8
}
fn default_dpr() -> f64 {
    1.0
}
fn default_profile_status() -> String {
    "new".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserProfile {
    pub id: String,
    pub name: String,
    pub tag: String,
    pub tag_color: String,
    #[serde(default = "default_profile_status")]
    pub status: String, // "new" | "warming" | "ready" | "active" | "checkpoint"
    pub network_mode: String, // "zapretone" | "direct" | "custom"
    pub custom_proxy: String, // e.g. "socks5://user:pass@1.2.3.4:1080" or "http://..."
    pub notes: String,
    pub created_at: String,
    pub fingerprint: ProfileFingerprint,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeedDialTile {
    pub id: String,
    pub title: String,
    pub url: String,
    pub color: String,
}

pub fn default_speed_dial_tiles() -> Vec<SpeedDialTile> {
    vec![
        SpeedDialTile {
            id: "yt".into(),
            title: "YouTube".into(),
            url: "https://www.youtube.com".into(),
            color: "#c91e1e".into(),
        },
        SpeedDialTile {
            id: "dc".into(),
            title: "Discord".into(),
            url: "https://discord.com/app".into(),
            color: "#5865f2".into(),
        },
        SpeedDialTile {
            id: "tw".into(),
            title: "Twitch".into(),
            url: "https://www.twitch.tv".into(),
            color: "#7c3aed".into(),
        },
        SpeedDialTile {
            id: "rd".into(),
            title: "Reddit".into(),
            url: "https://www.reddit.com".into(),
            color: "#ea580c".into(),
        },
        SpeedDialTile {
            id: "st".into(),
            title: "Speedtest".into(),
            url: "https://www.speedtest.net".into(),
            color: "#1f2937".into(),
        },
        SpeedDialTile {
            id: "gh".into(),
            title: "GitHub".into(),
            url: "https://github.com".into(),
            color: "#27272a".into(),
        },
        SpeedDialTile {
            id: "bl".into(),
            title: "BrowserLeaks".into(),
            url: "https://browserleaks.com".into(),
            color: "#7a8f52".into(),
        },
        SpeedDialTile {
            id: "wh".into(),
            title: "Whoer".into(),
            url: "https://whoer.net".into(),
            color: "#0f766e".into(),
        },
    ]
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    // Theme (Opera GX style, default olive accent #7a8f52)
    pub accent_color: String,
    pub background_preset: String, // "nebula" | "grid" | "obsidian" | "waves" | "custom"
    pub custom_bg_data_url: Option<String>,
    #[serde(default = "default_speed_dial_tiles")]
    pub speed_dial_tiles: Vec<SpeedDialTile>,

    // GX Control limits
    pub net_limit_enabled: bool,
    pub net_limit_mbps: f64, // MB/s
    pub ram_limit_enabled: bool,
    pub ram_limit_gb: f64,
    pub ram_hard_limit: bool,
    pub cpu_limit_enabled: bool,
    pub cpu_limit_percent: u32,

    // ZapretOne settings
    pub selected_strategy: Option<String>,
    pub cloudflare_mode: String,
    #[serde(default = "default_true")]
    pub browser_only_zapret: bool,
    pub game_filter_enabled: bool,
    pub youtube_ws_mode: String,
    pub test_url: String,

    // App behavior & versions
    pub minimize_to_tray: bool,
    #[serde(default)]
    pub startup_boost: bool,
    /// Auto-sleep idle background profiles after N minutes (0 = disabled)
    #[serde(default = "default_profile_sleep_minutes")]
    pub profile_sleep_minutes: u32,
    #[serde(default)]
    pub last_active_profile_id: Option<String>,
    pub auto_connect_zapret: bool,
    pub installed_zapret_version: Option<String>,
    pub installed_camoufox_version: Option<String>,
    pub onboarding_completed: bool,

    // Persisted window state (restored across app & PC restarts like Chrome)
    #[serde(default)]
    pub window_maximized: bool,
    #[serde(default)]
    pub window_width: Option<u32>,
    #[serde(default)]
    pub window_height: Option<u32>,
    #[serde(default)]
    pub window_x: Option<i32>,
    #[serde(default)]
    pub window_y: Option<i32>,
}

fn default_profile_sleep_minutes() -> u32 {
    20
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            accent_color: "#7a8f52".to_string(),
            background_preset: "nebula".to_string(),
            custom_bg_data_url: None,
            speed_dial_tiles: default_speed_dial_tiles(),
            net_limit_enabled: false,
            net_limit_mbps: 10.0,
            ram_limit_enabled: false,
            ram_limit_gb: 4.0,
            ram_hard_limit: false,
            cpu_limit_enabled: false,
            cpu_limit_percent: 50,
            selected_strategy: None,
            cloudflare_mode: "proxy".to_string(),
            browser_only_zapret: true,
            game_filter_enabled: false,
            youtube_ws_mode: "ws-disorder".to_string(),
            test_url: "https://discord.com/api/v10/gateway".to_string(),
            minimize_to_tray: true,
            startup_boost: false,
            profile_sleep_minutes: 20,
            last_active_profile_id: None,
            auto_connect_zapret: false,
            installed_zapret_version: None,
            installed_camoufox_version: None,
            onboarding_completed: false,
            window_maximized: false,
            window_width: None,
            window_height: None,
            window_x: None,
            window_y: None,
        }
    }
}

/// Registers or removes RocketOne from Windows user autostart (`HKCU\...\Run`) with `--background`
/// so RocketOne pre-warms silently in the system tray at login just like Chrome Startup Boost (zero UAC).
pub fn apply_windows_startup_boost(enabled: bool) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::{Command, Stdio};
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let run_key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
        if enabled {
            if let Ok(exe) = std::env::current_exe() {
                let val = format!("\"{}\" --background", exe.to_string_lossy());
                let _ = Command::new("reg")
                    .args(["add", run_key, "/v", "RocketOne", "/t", "REG_SZ", "/d", &val, "/f"])
                    .creation_flags(CREATE_NO_WINDOW)
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
        } else {
            let _ = Command::new("reg")
                .args(["delete", run_key, "/v", "RocketOne", "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enabled;
    }
}

pub fn app_data_dir() -> PathBuf {
    let base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("RocketOne");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn config_path() -> PathBuf {
    app_data_dir().join("config.json")
}

pub fn profiles_index_path() -> PathBuf {
    app_data_dir().join("profiles.json")
}

pub fn profiles_dir() -> PathBuf {
    let dir = app_data_dir().join("profiles");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn profile_data_dir(profile_id: &str) -> PathBuf {
    profiles_dir().join(profile_id)
}

pub fn camoufox_dir() -> PathBuf {
    app_data_dir().join("camoufox")
}

pub fn zapret_dir() -> PathBuf {
    app_data_dir().join("zapret")
}

pub fn zapret_backup_dir() -> PathBuf {
    app_data_dir().join("zapret_backup")
}

pub fn load_config() -> AppConfig {
    if let Ok(content) = fs::read_to_string(config_path()) {
        if let Ok(cfg) = serde_json::from_str::<AppConfig>(&content) {
            return cfg;
        }
    }
    AppConfig::default()
}

pub fn save_config(cfg: &AppConfig) -> Result<(), String> {
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Failed to serialize config: {e}"))?;
    fs::write(config_path(), json).map_err(|e| format!("Failed to write config: {e}"))
}

pub fn load_profiles() -> Vec<BrowserProfile> {
    if let Ok(content) = fs::read_to_string(profiles_index_path()) {
        if let Ok(list) = serde_json::from_str::<Vec<BrowserProfile>>(&content) {
            if !list.is_empty() {
                return list;
            }
        }
    }
    let default_profile = crate::camoufox::create_default_profile();
    let list = vec![default_profile];
    let _ = save_profiles(&list);
    list
}

pub fn save_profiles(profiles: &[BrowserProfile]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(profiles)
        .map_err(|e| format!("Failed to serialize profiles: {e}"))?;
    fs::write(profiles_index_path(), json).map_err(|e| format!("Failed to write profiles: {e}"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedProfileEntry {
    pub profile: BrowserProfile,
    pub deleted_at: String,
}

pub fn deleted_profiles_path() -> PathBuf {
    app_data_dir().join("deleted_profiles.json")
}

pub fn load_deleted_profiles() -> Vec<DeletedProfileEntry> {
    if let Ok(content) = fs::read_to_string(deleted_profiles_path()) {
        if let Ok(list) = serde_json::from_str::<Vec<DeletedProfileEntry>>(&content) {
            return list;
        }
    }
    Vec::new()
}

pub fn save_deleted_profiles(list: &[DeletedProfileEntry]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(list)
        .map_err(|e| format!("Failed to serialize deleted profiles: {e}"))?;
    fs::write(deleted_profiles_path(), json)
        .map_err(|e| format!("Failed to write deleted profiles: {e}"))
}
