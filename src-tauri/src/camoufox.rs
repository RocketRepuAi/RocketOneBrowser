use crate::config::{
    camoufox_dir, profile_data_dir, AppConfig, BrowserProfile, ProfileFingerprint,
};
use chrono::Local;
use futures_util::StreamExt;
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

const CAMOUFOX_WEB_LATEST: &str = "https://github.com/daijro/camoucat/releases/latest";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CamoufoxReleaseInfo {
    pub tag_name: String,
    pub zip_url: Option<String>,
    pub html_url: String,
    pub installed_version: Option<String>,
    pub update_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CamoufoxDownloadProgress {
    pub percent: u8,
    pub downloaded_mb: f64,
    pub total_mb: f64,
    pub stage: String,
}

fn find_exe_recursive(dir: &Path, names: &[&str], depth: u8) -> Option<PathBuf> {
    for name in names {
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    if depth == 0 {
        return None;
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                if let Some(found) = find_exe_recursive(&path, names, depth - 1) {
                    return Some(found);
                }
            }
        }
    }
    None
}

pub fn find_camoufox_exe() -> Option<PathBuf> {
    let root = camoufox_dir();
    if !root.exists() {
        return None;
    }
    // Upstream daijro/camoufox was renamed to daijro/camoucat (v159+), shipping camoucat.exe
    find_exe_recursive(&root, &["camoucat.exe", "camoufox.exe", "firefox.exe"], 4)
}

pub fn is_camoufox_installed() -> bool {
    find_camoufox_exe().is_some()
}

/// Extracts major.minor version (e.g. "159.0") from installed Camoucat/Camoufox tag (e.g. "v159.0-beta.46").
pub fn extract_engine_version(tag: Option<&str>) -> String {
    if let Some(raw) = tag {
        let trimmed = raw.trim().trim_start_matches(['v', 'V']);
        let digits: String = trimmed
            .chars()
            .take_while(|c| c.is_ascii_digit() || *c == '.')
            .collect();
        let mut parts = digits.split('.').filter(|s| !s.is_empty());
        if let Some(major) = parts.next() {
            if major.parse::<u32>().is_ok() {
                let minor = parts.next().unwrap_or("0");
                return format!("{major}.{minor}");
            }
        }
    }
    "159.0".to_string()
}

/// Rewrites `rv:<ver>` and `Firefox/<ver>` inside a User-Agent string to match the actual installed engine version.
pub fn sync_ua_to_engine(ua: &str, engine_ver: &str) -> String {
    let mut out = ua.to_string();
    if let Some(idx) = out.find("rv:") {
        let start = idx + 3;
        let end = out[start..]
            .find(|c: char| !c.is_ascii_digit() && c != '.')
            .map(|o| start + o)
            .unwrap_or(out.len());
        if end > start {
            out.replace_range(start..end, engine_ver);
        }
    }
    if let Some(idx) = out.find("Firefox/") {
        let start = idx + 8;
        let end = out[start..]
            .find(|c: char| !c.is_ascii_digit() && c != '.')
            .map(|o| start + o)
            .unwrap_or(out.len());
        if end > start {
            out.replace_range(start..end, engine_ver);
        }
    }
    out
}

pub fn generate_fingerprint(os_preset: &str) -> ProfileFingerprint {
    let mut rng = rand::thread_rng();
    let resolutions = [
        (1920, 1080),
        (2560, 1440),
        (1680, 1050),
        (1536, 864),
        (1440, 900),
        (1366, 768),
    ];
    let (sw, sh) = resolutions[rng.gen_range(0..resolutions.len())];
    let cores_choices = [4, 6, 8, 12, 16];
    let cpu_cores = cores_choices[rng.gen_range(0..cores_choices.len())];
    let mem_choices = [8u8, 16, 16, 32];
    let device_memory = mem_choices[rng.gen_range(0..mem_choices.len())];
    let canvas_offset = rng.gen_range(-4..=4);

    match os_preset {
        "macos" => {
            let renderers = [
                ("Apple", "Apple M1"),
                ("Apple", "Apple M1 Pro"),
                ("Apple", "Apple M2"),
                ("Apple", "Apple M2 Pro"),
                ("Apple", "Apple M3"),
                ("Apple", "Apple M3 Pro"),
            ];
            let (vendor, renderer) = renderers[rng.gen_range(0..renderers.len())];
            let mac_res = [(1440, 900), (1512, 982), (1728, 1117), (1680, 1050)];
            let (msw, msh) = mac_res[rng.gen_range(0..mac_res.len())];
            ProfileFingerprint {
                os_preset: "macos".to_string(),
                user_agent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:159.0) Gecko/20100101 Firefox/159.0".to_string(),
                platform: "MacIntel".to_string(),
                oscpu: "Intel Mac OS X 10.15".to_string(),
                screen_width: msw,
                screen_height: msh,
                cpu_cores,
                device_memory,
                device_pixel_ratio: 2.0,
                timezone: "Europe/Moscow".to_string(),
                language: "ru-RU".to_string(),
                webgl_vendor: vendor.to_string(),
                webgl_renderer: renderer.to_string(),
                canvas_offset,
                geo_latitude: None,
                geo_longitude: None,
                webrtc_ip: None,
                custom_user_agent: false,
            }
        }
        "linux" => {
            let renderers = [
                ("Mesa", "Mesa Intel(R) UHD Graphics 770"),
                ("Mesa", "Mesa Intel(R) Iris(R) Xe Graphics"),
                ("AMD", "AMD Radeon RX 6600 XT (radeonsi, navi23)"),
                ("AMD", "AMD Radeon RX 6700 XT (radeonsi, navi22)"),
                ("NVIDIA Corporation", "NVIDIA GeForce RTX 3060/PCIe/SSE2"),
                ("NVIDIA Corporation", "NVIDIA GeForce RTX 4070/PCIe/SSE2"),
            ];
            let (vendor, renderer) = renderers[rng.gen_range(0..renderers.len())];
            ProfileFingerprint {
                os_preset: "linux".to_string(),
                user_agent: "Mozilla/5.0 (X11; Linux x86_64; rv:159.0) Gecko/20100101 Firefox/159.0".to_string(),
                platform: "Linux x86_64".to_string(),
                oscpu: "Linux x86_64".to_string(),
                screen_width: sw,
                screen_height: sh,
                cpu_cores,
                device_memory,
                device_pixel_ratio: 1.0,
                timezone: "Europe/Moscow".to_string(),
                language: "ru-RU".to_string(),
                webgl_vendor: vendor.to_string(),
                webgl_renderer: renderer.to_string(),
                canvas_offset,
                geo_latitude: None,
                geo_longitude: None,
                webrtc_ip: None,
                custom_user_agent: false,
            }
        }
        _ => {
            let renderers = [
                ("Google Inc. (NVIDIA)", "ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (NVIDIA)", "ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (NVIDIA)", "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (NVIDIA)", "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (NVIDIA)", "ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (NVIDIA)", "ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (NVIDIA)", "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (NVIDIA)", "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 SUPER Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (NVIDIA)", "ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (AMD)", "ANGLE (AMD, AMD Radeon RX 580 Series Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (AMD)", "ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (AMD)", "ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (AMD)", "ANGLE (AMD, AMD Radeon RX 7800 XT Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (Intel)", "ANGLE (Intel, Intel(R) UHD Graphics 770 Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (Intel)", "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)"),
                ("Google Inc. (Intel)", "ANGLE (Intel, Intel(R) Arc(TM) A750 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)"),
            ];
            let (vendor, renderer) = renderers[rng.gen_range(0..renderers.len())];
            let dpr_choices = [1.0, 1.0, 1.25, 1.5];
            let dpr = dpr_choices[rng.gen_range(0..dpr_choices.len())];
            ProfileFingerprint {
                os_preset: "windows".to_string(),
                user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:159.0) Gecko/20100101 Firefox/159.0".to_string(),
                platform: "Win32".to_string(),
                oscpu: "Windows NT 10.0; Win64; x64".to_string(),
                screen_width: sw,
                screen_height: sh,
                cpu_cores,
                device_memory,
                device_pixel_ratio: dpr,
                timezone: "Europe/Moscow".to_string(),
                language: "ru-RU".to_string(),
                webgl_vendor: vendor.to_string(),
                webgl_renderer: renderer.to_string(),
                canvas_offset,
                geo_latitude: None,
                geo_longitude: None,
                webrtc_ip: None,
                custom_user_agent: false,
            }
        }
    }
}

pub fn create_default_profile() -> BrowserProfile {
    BrowserProfile {
        id: "default-main".to_string(),
        name: "Основной".to_string(),
        tag: "Личный".to_string(),
        tag_color: "#7a8f52".to_string(),
        status: "active".to_string(),
        network_mode: "zapretone".to_string(),
        custom_proxy: String::new(),
        notes: "Главный повседневный профиль с обходом блокировок".to_string(),
        created_at: Local::now().format("%d.%m.%Y").to_string(),
        fingerprint: generate_fingerprint("windows"),
    }
}

pub async fn fetch_latest_camoufox_release(
    installed_version: Option<String>,
) -> Result<CamoufoxReleaseInfo, String> {
    let client = reqwest::Client::builder()
        .user_agent("RocketOne/0.1")
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let resp = client
        .get(CAMOUFOX_WEB_LATEST)
        .send()
        .await
        .map_err(|e| format!("Не удалось проверить релиз Camoufox: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub вернул статус {}", resp.status()));
    }

    let final_url = resp.url().to_string();
    let tag_name = final_url
        .split("/releases/tag/")
        .nth(1)
        .map(|s| s.split(['?', '#']).next().unwrap_or(s).trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Не удалось определить тег последнего релиза Camoufox".to_string())?;

    let repo_releases_base = final_url
        .split("/releases/tag/")
        .next()
        .unwrap_or("https://github.com/daijro/camoucat");
    let expanded_url = format!("{repo_releases_base}/releases/expanded_assets/{tag_name}");
    let mut zip_url = None;
    if let Ok(assets_resp) = client.get(&expanded_url).send().await {
        if let Ok(html) = assets_resp.text().await {
            for part in html.split("href=\"") {
                if let Some(href) = part.split('"').next() {
                    let lower = href.to_lowercase();
                    if lower.contains("/releases/download/")
                        && lower.ends_with("-win.x86_64.zip")
                    {
                        zip_url = Some(if href.starts_with("http") {
                            href.to_string()
                        } else {
                            format!("https://github.com{href}")
                        });
                        break;
                    }
                }
            }
        }
    }

    let actually_installed = is_camoufox_installed();
    let effective_installed = if actually_installed {
        installed_version
    } else {
        None
    };
    let update_available = match &effective_installed {
        Some(v) => v != &tag_name,
        None => true,
    };

    Ok(CamoufoxReleaseInfo {
        tag_name,
        zip_url,
        html_url: final_url,
        installed_version: effective_installed,
        update_available,
    })
}

/// Downloads and extracts Camoufox Windows x64 build with NO total timeout (supports large archives).
pub async fn download_and_install_camoufox<F>(
    zip_url: &str,
    on_progress: F,
) -> Result<(), String>
where
    F: Fn(CamoufoxDownloadProgress),
{
    let client = reqwest::Client::builder()
        .user_agent("RocketOne/0.1")
        .connect_timeout(std::time::Duration::from_secs(25))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let resp = client
        .get(zip_url)
        .send()
        .await
        .map_err(|e| format!("Ошибка скачивания Camoufox: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Сервер вернул ошибку {}", resp.status()));
    }

    let total_size = resp.content_length().unwrap_or(0);
    let total_mb = (total_size as f64) / (1024.0 * 1024.0);
    let tmp_zip = crate::config::app_data_dir().join("camoufox_download.zip");
    let mut file = File::create(&tmp_zip)
        .map_err(|e| format!("Не удалось создать временный файл: {e}"))?;

    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 0;
    let mut stream = resp.bytes_stream();

    on_progress(CamoufoxDownloadProgress {
        percent: 1,
        downloaded_mb: 0.0,
        total_mb: (total_mb * 10.0).round() / 10.0,
        stage: "Скачивание Camoufox...".to_string(),
    });

    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("Ошибка потока загрузки Camoufox: {e}"))?;
        file.write_all(&bytes)
            .map_err(|e| format!("Ошибка записи на диск: {e}"))?;
        downloaded += bytes.len() as u64;
        if total_size > 0 {
            let pct = ((downloaded as f64 / total_size as f64) * 85.0) as u8;
            if pct > last_pct {
                last_pct = pct;
                let dl_mb = (downloaded as f64) / (1024.0 * 1024.0);
                on_progress(CamoufoxDownloadProgress {
                    percent: pct.max(1),
                    downloaded_mb: (dl_mb * 10.0).round() / 10.0,
                    total_mb: (total_mb * 10.0).round() / 10.0,
                    stage: "Скачивание Camoufox...".to_string(),
                });
            }
        }
    }
    drop(file);

    on_progress(CamoufoxDownloadProgress {
        percent: 88,
        downloaded_mb: (total_mb * 10.0).round() / 10.0,
        total_mb: (total_mb * 10.0).round() / 10.0,
        stage: "Распаковка движка Camoufox...".to_string(),
    });

    let dest = camoufox_dir();
    if dest.exists() {
        let _ = fs::remove_dir_all(&dest);
    }
    fs::create_dir_all(&dest)
        .map_err(|e| format!("Не удалось создать папку camoufox: {e}"))?;

    extract_zip(&tmp_zip, &dest)?;
    let _ = fs::remove_file(&tmp_zip);

    if find_camoufox_exe().is_none() {
        return Err(
            "Архив Camoufox распакован, но исполняемый файл (camoucat.exe / camoufox.exe) не найден."
                .to_string(),
        );
    }

    on_progress(CamoufoxDownloadProgress {
        percent: 100,
        downloaded_mb: (total_mb * 10.0).round() / 10.0,
        total_mb: (total_mb * 10.0).round() / 10.0,
        stage: "Camoufox готов к работе!".to_string(),
    });

    Ok(())
}

fn extract_zip(zip_path: &Path, dest: &Path) -> Result<(), String> {
    let file = File::open(zip_path).map_err(|e| format!("Не удалось открыть архив: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Повреждённый архив Camoufox: {e}"))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Ошибка чтения архива: {e}"))?;
        let raw_name = entry.name().replace('\\', "/");
        if raw_name.is_empty() {
            continue;
        }
        let out_path = dest.join(&raw_name);
        if !out_path.starts_with(dest) {
            continue;
        }
        if entry.is_dir() {
            let _ = fs::create_dir_all(&out_path);
        } else {
            if let Some(parent) = out_path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let mut out_file = File::create(&out_path)
                .map_err(|e| format!("Ошибка создания {}: {e}", out_path.display()))?;
            io::copy(&mut entry, &mut out_file)
                .map_err(|e| format!("Ошибка распаковки {}: {e}", out_path.display()))?;
        }
    }
    Ok(())
}

/// Terminates any orphaned/zombie camoucat.exe / camoufox.exe processes that may hold locks on DLLs or profile parent.lock
pub fn kill_stray_camoufox() {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        for image_name in ["camoucat.exe", "camoufox.exe"] {
            let _ = Command::new("taskkill")
                .args(["/F", "/T", "/IM", image_name])
                .creation_flags(0x08000000)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
}

fn build_unified_chrome_css(accent: &str) -> String {
    format!(
        r#"/* RocketOne Unified Theme v2 (matches top SessionTabStrip 1:1) */
:root,
#main-window,
#browser,
browser {{
  border: 0 !important;
  outline: 0 !important;
  margin: 0 !important;
  box-shadow: none !important;
}}

#navigator-toolbox,
#titlebar,
#TabsToolbar,
.titlebar-spacer,
toolbar {{
  -moz-window-dragging: no-drag !important;
}}

:root {{
  --rocket-accent: {accent};
  --toolbar-bgcolor: #0f1115 !important;
  --lwt-accent-color: #090a0c !important;
  --lwt-text-color: #e4e4e7 !important;
  --toolbar-field-background-color: #0c0e11 !important;
  --toolbar-field-border-color: #27272a !important;
  --toolbar-field-focus-border-color: var(--rocket-accent) !important;
  --tab-selected-bgcolor: #15181d !important;
  --tab-selected-textcolor: #ffffff !important;
  --tab-min-height: 29px !important;
  --tab-block-margin: 2px !important;
  --tab-border-radius: 8px !important;
  --urlbar-border-radius: 8px !important;
  --chrome-block-radius: 8px !important;
  --toolbarbutton-border-radius: 8px !important;
  --border-radius-small: 6px !important;
  --border-radius-medium: 8px !important;
  --border-radius-large: 8px !important;
  --border-radius-xlarge: 8px !important;
  --tab-group-line-thickness: 0px !important;
}}

#navigator-toolbox {{
  border-top: 0 !important;
  border-bottom: 1px solid #1e2228 !important;
  background-color: #090a0c !important;
  box-shadow: none !important;
}}

#TabsToolbar {{
  background-color: #090a0c !important;
  padding: 2px 6px 0 6px !important;
  min-height: 36px !important;
  border-top: 0 !important;
}}

#nav-bar {{
  background-color: #0f1115 !important;
  border-top: 1px solid rgba(39, 39, 42, 0.7) !important;
  padding-block: 2px !important;
  box-shadow: none !important;
}}

.titlebar-buttonbox-container,
.titlebar-spacer,
#fxa-toolbar-menu-button {{
  display: none !important;
}}

#PersonalToolbar {{
  background-color: #0c0e12 !important;
  border-bottom: 1px solid #1e2228 !important;
  padding: 2px 8px !important;
}}

/* ---- Tabs: exact match with RocketOne top SessionTabStrip ---- */
#tabbrowser-tabs .tabbrowser-tab {{
  padding-inline: 2px !important;
  color: #a1a1aa !important;
}}

#tabbrowser-tabs .tabbrowser-tab:hover {{
  color: #e4e4e7 !important;
}}

#tabbrowser-tabs .tabbrowser-tab[selected],
#tabbrowser-tabs .tabbrowser-tab[selected="true"],
#tabbrowser-tabs .tabbrowser-tab[visuallyselected] {{
  color: #ffffff !important;
}}

#tabbrowser-tabs .tabbrowser-tab .tab-background {{
  background: #0e1014 !important;
  background-image: none !important;
  border: 1px solid rgba(39, 39, 42, 0.85) !important;
  border-image: none !important;
  border-radius: 8px 8px 0 0 !important;
  box-shadow: none !important;
  outline: none !important;
  margin-block: 2px 1px !important;
  transition: background-color 140ms ease, border-color 140ms ease !important;
}}

#tabbrowser-tabs .tabbrowser-tab .tab-background::before,
#tabbrowser-tabs .tabbrowser-tab .tab-background::after {{
  display: none !important;
  content: none !important;
}}

#tabbrowser-tabs .tabbrowser-tab:hover:not([selected]):not([visuallyselected]) .tab-background {{
  background: #13161c !important;
  border-color: rgba(63, 63, 70, 0.95) !important;
}}

#tabbrowser-tabs .tabbrowser-tab[selected] .tab-background,
#tabbrowser-tabs .tabbrowser-tab[selected="true"] .tab-background,
#tabbrowser-tabs .tabbrowser-tab[visuallyselected] .tab-background {{
  background: #15181d !important;
  background-image: none !important;
  border: 1px solid color-mix(in srgb, var(--rocket-accent) 50%, #262a30) !important;
  border-top: 2px solid var(--rocket-accent) !important;
  border-image: none !important;
  border-radius: 8px 8px 0 0 !important;
  box-shadow: none !important;
  outline: none !important;
}}

.tab-label {{
  font-size: 12px !important;
  font-weight: 500 !important;
}}

.tab-close-button {{
  border-radius: 9999px !important;
  padding: 3px !important;
  width: 18px !important;
  height: 18px !important;
  opacity: 0.75 !important;
  transition: background-color 120ms ease, color 120ms ease, opacity 120ms ease !important;
}}

.tab-close-button:hover {{
  background-color: rgba(255, 255, 255, 0.16) !important;
  color: #ffffff !important;
  opacity: 1 !important;
}}

#tabs-newtab-button,
#new-tab-button {{
  border-radius: 9999px !important;
  margin-inline: 2px !important;
}}

#tabs-newtab-button:hover > .toolbarbutton-icon,
#new-tab-button:hover > .toolbarbutton-icon {{
  background-color: rgba(255, 255, 255, 0.14) !important;
  border-radius: 9999px !important;
}}

/* ---- Tab Groups: exact match with RocketOne top group container & pill ---- */
#tabbrowser-tabs tab-group {{
  display: flex !important;
  align-items: center !important;
  background: rgba(24, 24, 27, 0.65) !important;
  border: 1px solid rgba(39, 39, 42, 0.8) !important;
  border-radius: 8px !important;
  padding: 1px 4px !important;
  margin: 2px 3px 1px 3px !important;
  gap: 2px !important;
}}

#tabbrowser-tabs tab-group::before,
#tabbrowser-tabs tab-group::after,
#tabbrowser-tabs tab-group .tab-group-line,
#tabbrowser-tabs tab-group .tab-group-label-container::before,
#tabbrowser-tabs tab-group .tab-group-label-container::after {{
  display: none !important;
  content: none !important;
  height: 0 !important;
  border: 0 !important;
}}

#tabbrowser-tabs tab-group .tab-group-label-container {{
  display: flex !important;
  align-items: center !important;
  margin-inline: 0 3px !important;
  padding: 0 !important;
  border: 0 !important;
  background: transparent !important;
}}

#tabbrowser-tabs tab-group .tab-group-label {{
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 6px !important;
  background: color-mix(in srgb, var(--tab-group-color) 18%, #0e1014) !important;
  border: 1px solid color-mix(in srgb, var(--tab-group-color) 58%, transparent) !important;
  color: #ffffff !important;
  border-radius: 6px !important;
  padding: 2px 8px !important;
  min-height: 22px !important;
  max-height: 24px !important;
  min-width: 24px !important;
  width: auto !important;
  font-size: 11px !important;
  font-weight: 600 !important;
  line-height: 1.2 !important;
  box-shadow: none !important;
  outline: none !important;
  transition: background-color 140ms ease, border-color 140ms ease !important;
}}

#tabbrowser-tabs tab-group .tab-group-label::before {{
  content: "" !important;
  display: inline-block !important;
  width: 8px !important;
  height: 8px !important;
  border-radius: 9999px !important;
  background-color: var(--tab-group-color) !important;
  flex-shrink: 0 !important;
}}

#tabbrowser-tabs tab-group .tab-group-label:hover {{
  background: color-mix(in srgb, var(--tab-group-color) 30%, #15181d) !important;
  border-color: var(--tab-group-color) !important;
}}

/* Bottom group accent stripe on member tabs (exact match with top SessionTabStrip) */
#tabbrowser-tabs tab-group .tabbrowser-tab .tab-background {{
  border-bottom: 2px solid var(--tab-group-color) !important;
}}

/* ---- Address bar ---- */
#urlbar,
#urlbar-background,
#urlbar-input-container {{
  border-radius: 8px !important;
}}

#urlbar-background {{
  background-color: #0c0e11 !important;
  border: 1px solid #27272a !important;
  box-shadow: none !important;
}}

#urlbar[focused="true"] > #urlbar-background,
#urlbar[focused] > #urlbar-background {{
  border-color: color-mix(in srgb, var(--rocket-accent) 75%, #27272a) !important;
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--rocket-accent) 30%, transparent) !important;
}}
"#
    )
}

/// Injects unified RocketOne theme (`userChrome.css`) and proxy/privacy/bookmarks/tab-groups preferences (`user.js`).
pub fn prepare_profile_files(
    profile: &BrowserProfile,
    cfg: &AppConfig,
    local_proxy_port: u16,
) -> Result<(PathBuf, String), String> {
    let pdir = profile_data_dir(&profile.id);
    let chrome_dir = pdir.join("chrome");
    fs::create_dir_all(&chrome_dir)
        .map_err(|e| format!("Не удалось создать папку профиля: {e}"))?;

    let accent = &cfg.accent_color;
    let speeddial_url = crate::speeddial_server::speeddial_url();

    // Remove legacy unused XPI if present (AutoConfig rocketone.cfg handles New Tab natively)
    let legacy_xpi = pdir.join("extensions").join("newtab@rocketone.app.xpi");
    if legacy_xpi.exists() {
        let _ = fs::remove_file(&legacy_xpi);
    }

    // 1. Unified RocketOne theme in userChrome.css
    let user_chrome_css = build_unified_chrome_css(accent);
    let chrome_css_path = chrome_dir.join("userChrome.css");
    if fs::read_to_string(&chrome_css_path).ok().as_deref() != Some(user_chrome_css.as_str()) {
        fs::write(&chrome_css_path, user_chrome_css)
            .map_err(|e| format!("Не удалось записать userChrome.css: {e}"))?;
    }

    // 2. user.js: Monolithic borderless client area (inTitlebar=0), disable Nova pill UI, GPU accel, warm caches
    let api_token = crate::speeddial_server::api_token();
    let profile_id_escaped = profile.id.replace('"', "");
    let accent_escaped = accent.replace('"', "");
    let user_js = format!(
        r#"// Managed by RocketOne Browser
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);
user_pref("browser.nova.enabled", false);
user_pref("rocketone.profileId", "{profile_id_escaped}");
user_pref("rocketone.apiToken", "{api_token}");
user_pref("rocketone.accentColor", "{accent_escaped}");
user_pref("browser.tabs.inTitlebar", 0);
user_pref("browser.tabs.tabMinWidth", 42);
user_pref("browser.tabs.tabClipWidth", 90);
user_pref("browser.startup.homepage", "{speeddial_url}");
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("browser.startup.page", 3);
user_pref("browser.startup.preXulSkeletonUI", false);
user_pref("browser.sessionstore.resume_from_crash", true);
user_pref("browser.sessionstore.restore_on_demand", true);
user_pref("browser.sessionstore.restore_pinned_tabs_on_demand", true);
user_pref("browser.sessionstore.interval", 60000);
user_pref("browser.toolbars.bookmarks.visibility", "always");
user_pref("browser.tabs.groups.enabled", true);
user_pref("dom.ipc.processCount", 8);
user_pref("nglayout.initialpaint.delay", 0);
user_pref("gfx.webrender.all", true);
user_pref("layers.acceleration.force-enabled", true);
user_pref("media.hardware-video-decoding.enabled", true);
user_pref("browser.cache.disk.enable", true);
user_pref("browser.cache.disk.smart_size.enabled", true);
user_pref("browser.cache.memory.enable", true);
user_pref("browser.cache.memory.capacity", 131072);
user_pref("browser.sessionhistory.max_total_viewers", 2);
user_pref("browser.tabs.unloadOnLowMemory", true);
user_pref("browser.tabs.min_inactive_duration_before_unload", 180000);
user_pref("network.http.max-persistent-connections-per-server", 10);
user_pref("network.dnsCacheEntries", 1000);
user_pref("network.dnsCacheExpiration", 3600);
user_pref("toolkit.telemetry.enabled", false);
user_pref("datareporting.healthreport.uploadEnabled", false);
user_pref("extensions.pocket.enabled", false);
user_pref("extensions.autoDisableScopes", 0);
user_pref("extensions.enabledScopes", 15);
user_pref("browser.link.open_newwindow", 3);
user_pref("browser.link.open_newwindow.restriction", 0);
user_pref("browser.tabs.allowTabDetach", false);
user_pref("app.normandy.enabled", false);
user_pref("browser.newtabpage.activity-stream.telemetry", false);
user_pref("browser.newtabpage.activity-stream.feeds.telemetry", false);
user_pref("browser.ping-centre.telemetry", false);
user_pref("network.proxy.type", 1);
user_pref("network.proxy.http", "127.0.0.1");
user_pref("network.proxy.http_port", {local_proxy_port});
user_pref("network.proxy.ssl", "127.0.0.1");
user_pref("network.proxy.ssl_port", {local_proxy_port});
user_pref("network.proxy.share_proxy_settings", true);
user_pref("network.proxy.socks_remote_dns", true);
user_pref("network.proxy.no_proxies_on", "localhost, 127.0.0.1");
user_pref("media.peerconnection.ice.proxy_only_if_behind_proxy", true);
user_pref("media.peerconnection.ice.default_address_only", true);
user_pref("browser.shell.checkDefaultBrowser", false);
"#
    );
    let user_js_path = pdir.join("user.js");
    if fs::read_to_string(&user_js_path).ok().as_deref() != Some(user_js.as_str()) {
        fs::write(&user_js_path, user_js)
            .map_err(|e| format!("Не удалось записать user.js: {e}"))?;
    }

    Ok((pdir, speeddial_url))
}

/// Installs Firefox AutoConfig (`defaults/pref/autoconfig.js` + `rocketone.cfg`) in the Camoufox
/// install folder so clicking `+` or pressing Ctrl+T opens our synced RocketOne Speed Dial,
/// clears `http://127.0.0.1:47891/` from the address bar automatically (`gInitialPages`),
/// and runs the privileged local RocketOne Automation agent on demand.
fn install_camoufox_autoconfig(exe_path: &Path, speeddial_url: &str) {
    let Some(install_dir) = exe_path.parent() else {
        return;
    };
    let pref_dir = install_dir.join("defaults").join("pref");
    let _ = fs::create_dir_all(&pref_dir);

    let autoconfig_js = r#"// RocketOne AutoConfig loader
pref("general.config.filename", "rocketone.cfg");
pref("general.config.obscure_value", 0);
pref("general.config.sandbox_enabled", false);
"#;
    let ac_path = pref_dir.join("autoconfig.js");
    if fs::read_to_string(&ac_path).ok().as_deref() != Some(autoconfig_js) {
        let _ = fs::write(&ac_path, autoconfig_js);
    }

    let url_no_slash = speeddial_url.trim_end_matches('/');
    let unified_css_json = serde_json::to_string(&build_unified_chrome_css("__ROCKET_ACCENT__"))
        .unwrap_or_else(|_| "\"\"".to_string());
    let rocketone_cfg = format!(
        r##"// RocketOne AutoConfig — New Tab Speed Dial + Local Automation Bridge
try {{
  const {{ AboutNewTab }} = ChromeUtils.importESModule("resource:///modules/AboutNewTab.sys.mjs");
  AboutNewTab.newTabURL = "{speeddial_url}";
}} catch (e) {{
  try {{
    const {{ AboutNewTab }} = ChromeUtils.import("resource:///modules/AboutNewTab.jsm");
    AboutNewTab.newTabURL = "{speeddial_url}";
  }} catch (e2) {{}}
}}

try {{
  Services.obs.addObserver(function(subject) {{
    try {{
      subject.addEventListener("load", function() {{
        const href = subject.location ? String(subject.location.href || "") : "";
        if (href !== "chrome://browser/content/browser.xhtml") return;
        if (subject.gInitialPages && Array.isArray(subject.gInitialPages)) {{
          if (!subject.gInitialPages.includes("{speeddial_url}")) {{
            subject.gInitialPages.push("{speeddial_url}");
          }}
          if (!subject.gInitialPages.includes("{url_no_slash}")) {{
            subject.gInitialPages.push("{url_no_slash}");
          }}
        }}
        if (!subject.__rocketOneAutoStarted) {{
          subject.__rocketOneAutoStarted = true;
          try {{ applyRocketOneChromeTheme(subject); }} catch (e) {{}}
          subject.setTimeout(() => startRocketOneAutomationAgent(subject), 3000);
          subject.setTimeout(() => syncRocketOneCookies(subject), 3500);
          subject.addEventListener("unload", () => {{ try {{ exportRocketOneCookiesNow(); }} catch (e) {{}} }}, {{ once: true }});
        }}
      }}, {{ once: true }});
    }} catch (e) {{}}
  }}, "chrome-document-global-created");
}} catch (e) {{}}

function applyRocketOneChromeTheme(win) {{
  try {{
    const doc = win.document;
    if (!doc || doc.getElementById("rocketone-unified-theme")) return;
    let accent = "#fa1e4e";
    try {{
      const v = Services.prefs.getStringPref("rocketone.accentColor", "");
      if (v) accent = v;
    }} catch (e) {{}}
    const style = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
    style.id = "rocketone-unified-theme";
    style.textContent = {unified_css_json}.replace(/__ROCKET_ACCENT__/g, accent);
    (doc.head || doc.documentElement).appendChild(style);
  }} catch (e) {{}}
}}

async function syncRocketOneCookies(win) {{
  try {{
    const profDir = Services.dirsvc.get("ProfD", Ci.nsIFile).path;
    const sep = profDir.includes("\\") ? "\\" : "/";
    const importPath = profDir + sep + "rocketone_cookies_import.json";
    if (await win.IOUtils.exists(importPath)) {{
      const raw = await win.IOUtils.readUTF8(importPath);
      const list = JSON.parse(raw);
      if (Array.isArray(list)) {{
        const nowSec = Math.floor(Date.now() / 1000);
        for (const c of list) {{
          try {{
            const expiry = typeof c.expirationDate === "number" && c.expirationDate > nowSec
              ? Math.floor(c.expirationDate)
              : nowSec + 86400 * 365;
            const isSession = !c.expirationDate;
            Services.cookies.add(
              String(c.domain || ""),
              String(c.path || "/"),
              String(c.name || ""),
              String(c.value || ""),
              !!c.secure,
              !!c.httpOnly,
              isSession,
              expiry,
              {{}},
              Ci.nsICookie.SAMESITE_LAX,
              Ci.nsICookie.SCHEME_HTTPS
            );
          }} catch (e) {{}}
        }}
      }}
      await win.IOUtils.remove(importPath, {{ ignoreAbsent: true }});
    }}
    await exportRocketOneCookiesAsync(win);
  }} catch (e) {{}}
}}

function collectCookiesJson() {{
  const out = [];
  for (const c of Services.cookies.cookies) {{
    out.push({{
      domain: c.host,
      name: c.name,
      value: c.value,
      path: c.path,
      secure: c.isSecure,
      httpOnly: c.isHttpOnly,
      expirationDate: c.isSession ? null : c.expiry
    }});
  }}
  return JSON.stringify(out, null, 2);
}}

async function exportRocketOneCookiesAsync(win) {{
  try {{
    const profDir = Services.dirsvc.get("ProfD", Ci.nsIFile).path;
    const sep = profDir.includes("\\") ? "\\" : "/";
    const exportPath = profDir + sep + "rocketone_cookies_export.json";
    await win.IOUtils.writeUTF8(exportPath, collectCookiesJson());
  }} catch (e) {{}}
}}

function exportRocketOneCookiesNow() {{
  try {{
    const file = Services.dirsvc.get("ProfD", Ci.nsIFile);
    file.append("rocketone_cookies_export.json");
    const fos = Cc["@mozilla.org/network/file-output-stream;1"].createInstance(Ci.nsIFileOutputStream);
    fos.init(file, 0x02 | 0x08 | 0x20, 0o644, 0);
    const conv = Cc["@mozilla.org/intl/converter-output-stream;1"].createInstance(Ci.nsIConverterOutputStream);
    conv.init(fos, "UTF-8");
    conv.writeString(collectCookiesJson());
    conv.close();
  }} catch (e) {{}}
}}

function startRocketOneAutomationAgent(win) {{
  let profileId = "";
  let apiToken = "";
  try {{
    profileId = Services.prefs.getStringPref("rocketone.profileId", "");
    apiToken = Services.prefs.getStringPref("rocketone.apiToken", "");
  }} catch (e) {{}}
  if (!profileId || !apiToken) return;

  const baseUrl = "{url_no_slash}";
  let busy = false;

  async function postResult(cmdId, ok, message) {{
    try {{
      await win.fetch(baseUrl + "/api/automation/result", {{
        method: "POST",
        headers: {{
          "Content-Type": "application/json",
          "X-RocketOne-Token": apiToken,
        }},
        body: JSON.stringify({{ cmdId, ok: !!ok, message: String(message || "") }}),
      }});
    }} catch (e) {{}}
  }}

  function buildFrameScript(cmdId, step) {{
    const payload = JSON.stringify({{ cmdId, step }});
    return `(function() {{
      const data = ${{payload}};
      const cmdId = data.cmdId;
      const step = data.step;
      function done(ok, message) {{
        try {{ sendAsyncMessage("RocketOne:AutoResult", {{ cmdId, ok, message }}); }} catch (e) {{}}
      }}
      function isVisible(el) {{
        if (!el) return false;
        const st = content.getComputedStyle(el);
        if (!st || st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }}
      function findEl(selector, matchBy) {{
        const doc = content.document;
        if (!doc) return null;
        if (matchBy === "text") {{
          const needle = (selector || "").trim().toLowerCase();
          if (!needle) return null;
          const nodes = doc.querySelectorAll("button, a, [role='button'], input[type='submit'], input[type='button'], label, span, div");
          for (const el of nodes) {{
            if (!isVisible(el)) continue;
            const txt = (el.innerText || el.textContent || el.value || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").trim().toLowerCase();
            if (txt && txt.includes(needle)) return el;
          }}
          return null;
        }}
        try {{
          return doc.querySelector(selector);
        }} catch (e) {{
          return null;
        }}
      }}
      try {{
        if (step.kind === "click") {{
          const el = findEl(step.selector, step.matchBy);
          if (!el) return done(false, "Элемент не найден: " + step.selector);
          el.scrollIntoView({{ behavior: "smooth", block: "center" }});
          el.focus && el.focus();
          el.click();
          return done(true, "Клик выполнен");
        }}
        if (step.kind === "type") {{
          const el = findEl(step.selector, step.matchBy);
          if (!el) return done(false, "Поле ввода не найдено: " + step.selector);
          el.scrollIntoView({{ behavior: "smooth", block: "center" }});
          el.focus && el.focus();
          const proto = el.tagName === "TEXTAREA" ? content.HTMLTextAreaElement.prototype : content.HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, "value");
          const setVal = (v) => {{
            if (desc && desc.set) {{
              desc.set.call(el, v);
            }} else if (el.isContentEditable) {{
              el.textContent = v;
            }} else {{
              el.value = v;
            }}
          }};
          const finishType = () => {{
            el.dispatchEvent(new content.Event("change", {{ bubbles: true }}));
            if (step.pressEnter) {{
              el.dispatchEvent(new content.KeyboardEvent("keydown", {{ key: "Enter", code: "Enter", keyCode: 13, bubbles: true }}));
              el.dispatchEvent(new content.KeyboardEvent("keyup", {{ key: "Enter", code: "Enter", keyCode: 13, bubbles: true }}));
              if (el.form && el.form.requestSubmit) el.form.requestSubmit();
            }}
            done(true, step.humanType ? "Текст набран по буквам" : "Текст введён");
          }};
          const prev = step.clearFirst ? "" : (el.value || "");
          const txt = String(step.text || "");
          if (step.humanType && txt.length > 0) {{
            setVal(prev);
            let cur = prev;
            let idx = 0;
            (function nextChar() {{
              if (idx >= txt.length) {{
                return content.setTimeout(finishType, Math.floor(180 + Math.random() * 260));
              }}
              const ch = txt[idx++];
              el.dispatchEvent(new content.KeyboardEvent("keydown", {{ key: ch, bubbles: true }}));
              cur += ch;
              setVal(cur);
              el.dispatchEvent(new content.Event("input", {{ bubbles: true }}));
              el.dispatchEvent(new content.KeyboardEvent("keyup", {{ key: ch, bubbles: true }}));
              const delay = Math.floor(55 + Math.random() * 105);
              content.setTimeout(nextChar, delay);
            }})();
            return;
          }}
          setVal(prev + txt);
          el.dispatchEvent(new content.Event("input", {{ bubbles: true }}));
          return finishType();
        }}
        if (step.kind === "scroll") {{
          if (step.scrollMode === "bottom") {{
            content.window.scrollTo({{ top: content.document.body.scrollHeight, behavior: "smooth" }});
          }} else if (step.scrollMode === "top") {{
            content.window.scrollTo({{ top: 0, behavior: "smooth" }});
          }} else if (step.scrollMode === "toElement" && step.selector) {{
            const el = findEl(step.selector, step.matchBy);
            if (!el) return done(false, "Элемент для прокрутки не найден: " + step.selector);
            el.scrollIntoView({{ behavior: "smooth", block: "center" }});
          }} else {{
            const px = Math.abs(step.pixels || 500) * (step.scrollMode === "up" ? -1 : 1);
            content.window.scrollBy({{ top: px, behavior: "smooth" }});
          }}
          return done(true, "Прокрутка выполнена");
        }}
        if (step.kind === "key") {{
          const target = content.document.activeElement || content.document.body;
          const k = step.key || "Enter";
          target.dispatchEvent(new content.KeyboardEvent("keydown", {{ key: k, bubbles: true }}));
          target.dispatchEvent(new content.KeyboardEvent("keyup", {{ key: k, bubbles: true }}));
          return done(true, "Нажата клавиша " + k);
        }}
        if (step.kind === "waitFor") {{
          const deadline = Date.now() + Math.max(1000, step.timeoutMs || 8000);
          (function check() {{
            const el = findEl(step.selector, step.matchBy);
            if (el && isVisible(el)) return done(true, "Элемент появился");
            if (Date.now() > deadline) return done(false, "Элемент не появился: " + step.selector);
            content.setTimeout(check, 200);
          }})();
          return;
        }}
        if (step.kind === "humanScroll") {{
          const minD = Math.max(3000, Number(step.minMs || 12000));
          const maxD = Math.max(minD, Number(step.maxMs || 25000));
          const totalMs = Math.floor(minD + Math.random() * (maxD - minD));
          const endAt = Date.now() + totalMs;
          let moves = 0;
          (function tick() {{
            if (Date.now() >= endAt) {{
              return done(true, "Плавное чтение: " + Math.round(totalMs / 1000) + " с (" + moves + " прокруток)");
            }}
            const maxY = Math.max(0, (content.document.body.scrollHeight || 1200) - content.window.innerHeight);
            const curY = content.window.scrollY || 0;
            // 18% chance to scroll slightly back up like a real reader re-reading a paragraph
            const goUp = curY > 350 && (curY >= maxY - 80 || Math.random() < 0.18);
            const dist = Math.floor(180 + Math.random() * 440) * (goUp ? -1 : 1);
            content.window.scrollBy({{ top: dist, behavior: "smooth" }});
            moves += 1;
            const pause = Math.floor(1800 + Math.random() * 3400);
            const nextDelay = Math.min(pause, Math.max(250, endAt - Date.now()));
            content.setTimeout(tick, nextDelay);
          }})();
          return;
        }}
        if (step.kind === "clickRandomLink") {{
          const doc = content.document;
          const loc = content.location;
          const origin = loc ? loc.origin : "";
          const curHref = loc ? loc.href.split("#")[0] : "";
          const allowExt = !!step.allowExternal;
          let pool = [];
          if (allowExt) {{
            // Prioritize organic search result links on DuckDuckGo / Bing / Google
            const serpLinks = Array.from(
              doc.querySelectorAll("a[data-testid='result-title-a'], li.b_algo h2 a, #search a h3")
            )
              .map((n) => (n.tagName === "A" ? n : n.closest("a")))
              .filter((a) => a && isVisible(a) && String(a.href || "").startsWith("http"));
            if (serpLinks.length > 0) {{
              pool = serpLinks.slice(0, 8);
            }}
          }}
          if (pool.length === 0) {{
            const anchors = Array.from(doc.querySelectorAll("a[href]")).filter((a) => {{
              if (!isVisible(a)) return false;
              const href = String(a.href || "").trim();
              if (!href || !href.startsWith("http")) return false;
              if (!allowExt && origin && !href.startsWith(origin)) return false;
              if (allowExt && origin && href.startsWith(origin)) return false;
              if (href.split("#")[0] === curHref) return false;
              const low = href.toLowerCase();
              if (low.includes("login") || low.includes("signin") || low.includes("logout") || low.includes("register") || low.includes("signup") || low.includes("auth") || low.includes("accounts.google")) return false;
              const txt = (a.innerText || a.textContent || "").trim();
              return txt.length >= 4 && txt.length <= 140;
            }});
            pool = anchors.slice(0, allowExt ? 10 : 30);
          }}
          if (pool.length === 0) {{
            return done(true, "Подходящих ссылок не найдено — шаг пропущен");
          }}
          const pick = pool[Math.floor(Math.random() * pool.length)];
          const title = (pick.innerText || pick.textContent || pick.href || "").trim().slice(0, 42);
          pick.scrollIntoView({{ behavior: "smooth", block: "center" }});
          content.setTimeout(() => {{
            try {{
              pick.removeAttribute("target");
              pick.click();
              done(true, "Переход по ссылке: «" + title + "»");
            }} catch (e) {{
              done(false, String(e));
            }}
          }}, 650);
          return;
        }}
        done(false, "Неизвестный тип шага: " + step.kind);
      }} catch (err) {{
        done(false, String(err));
      }}
    }})();`;
  }}

  async function executeStep(cmdId, step) {{
    try {{
      const browser = win.gBrowser && win.gBrowser.selectedBrowser;
      if (!browser) {{
        await postResult(cmdId, false, "Нет активной вкладки");
        return;
      }}
      if (step.kind === "goto") {{
        let targetUrl = (step.url || "").trim();
        if (!targetUrl) {{
          await postResult(cmdId, false, "Пустой URL");
          return;
        }}
        if (!/^https?:\/\//i.test(targetUrl)) targetUrl = "https://" + targetUrl;
        const uri = Services.io.newURI(targetUrl);
        const principal = Services.scriptSecurityManager.getSystemPrincipal();
        browser.loadURI(uri, {{ triggeringPrincipal: principal }});
        await new Promise((r) => win.setTimeout(r, 1200));
        await postResult(cmdId, true, "Страница открыта");
        return;
      }}

      const mm = browser.messageManager;
      if (!mm) {{
        await postResult(cmdId, false, "MessageManager недоступен");
        return;
      }}
      const frameTimeout = Math.max(
        4000,
        (step.timeoutMs || 8000) + 2000,
        step.kind === "humanScroll" ? Math.max(step.maxMs || 25000, step.minMs || 12000) + 10000 : 0,
        step.kind === "type" && step.humanType ? String(step.text || "").length * 180 + 8000 : 0
      );
      const res = await new Promise((resolve) => {{
        let settled = false;
        const timer = win.setTimeout(() => {{
          if (!settled) {{
            settled = true;
            try {{ mm.removeMessageListener("RocketOne:AutoResult", onMsg); }} catch (e) {{}}
            resolve({{ ok: false, message: "Таймаут выполнения шага на странице" }});
          }}
        }}, frameTimeout);
        function onMsg(msg) {{
          if (msg.data && msg.data.cmdId === cmdId && !settled) {{
            settled = true;
            win.clearTimeout(timer);
            try {{ mm.removeMessageListener("RocketOne:AutoResult", onMsg); }} catch (e) {{}}
            resolve(msg.data);
          }}
        }}
        mm.addMessageListener("RocketOne:AutoResult", onMsg);
        const script = buildFrameScript(cmdId, step);
        mm.loadFrameScript("data:application/javascript;charset=utf-8," + encodeURIComponent(script), false);
      }});
      await postResult(cmdId, res.ok, res.message);
    }} catch (err) {{
      await postResult(cmdId, false, String(err));
    }}
  }}

  async function postRecordedStep(step) {{
    try {{
      await win.fetch(baseUrl + "/api/automation/recorded-step", {{
        method: "POST",
        headers: {{
          "Content-Type": "application/json",
          "X-RocketOne-Token": apiToken
        }},
        body: JSON.stringify(step)
      }});
    }} catch (e) {{}}
  }}

  function buildRecorderFrameScript() {{
    return `(function() {{
      try {{
        if (!content || !content.document) return;
        const doc = content.document;
        if (content.__rocketOneRecActive) return;
        content.__rocketOneRecActive = true;

        function ensureBadge() {{
          if (!doc.body || doc.getElementById("__rocketone_rec_badge")) return;
          const b = doc.createElement("div");
          b.id = "__rocketone_rec_badge";
          b.textContent = "● Запись RocketOne";
          b.style.cssText = "position:fixed;top:10px;right:14px;z-index:2147483647;background:rgba(220,38,38,0.92);color:#fff;font:600 12px/1 system-ui,sans-serif;padding:6px 12px;border-radius:999px;box-shadow:0 4px 16px rgba(0,0,0,0.45);pointer-events:none;letter-spacing:0.2px;";
          doc.body.appendChild(b);
        }}
        ensureBadge();
        const badgeTimer = content.setInterval(ensureBadge, 1200);

        function escCss(s) {{
          return String(s || "").replace(/([\\\\"\\[\\]])/g, "\\\\$1");
        }}

        function buildTarget(el, forInput) {{
          if (!el || el.nodeType !== 1) return {{ matchBy: "css", selector: "body" }};
          const tag = (el.tagName || "").toLowerCase();
          const name = el.getAttribute && el.getAttribute("name");
          if (name && name.length <= 60) {{
            return {{ matchBy: "css", selector: tag + '[name="' + escCss(name) + '"]' }};
          }}
          const testId = el.getAttribute && el.getAttribute("data-testid");
          if (testId && testId.length <= 60) {{
            return {{ matchBy: "css", selector: '[data-testid="' + escCss(testId) + '"]' }};
          }}
          const id = el.id;
          if (id && id.length <= 45 && !/\\d{{5,}}/.test(id)) {{
            return {{ matchBy: "css", selector: "#" + id.replace(/[^a-zA-Z0-9_-]/g, "\\\\$&") }};
          }}
          const aria = el.getAttribute && el.getAttribute("aria-label");
          if (aria && aria.trim().length > 0 && aria.trim().length <= 50) {{
            return {{ matchBy: "css", selector: tag + '[aria-label="' + escCss(aria.trim()) + '"]' }};
          }}
          if (forInput) {{
            const ph = el.getAttribute && el.getAttribute("placeholder");
            if (ph && ph.trim().length > 0 && ph.trim().length <= 50) {{
              return {{ matchBy: "css", selector: tag + '[placeholder="' + escCss(ph.trim()) + '"]' }};
            }}
          }} else {{
            const txt = (el.innerText || el.textContent || "").trim().replace(/\\s+/g, " ");
            if (txt.length >= 1 && txt.length <= 40) {{
              return {{ matchBy: "text", selector: txt }};
            }}
          }}
          const parts = [];
          let cur = el;
          for (let depth = 0; cur && cur.nodeType === 1 && depth < 3; depth++) {{
            let p = (cur.tagName || "").toLowerCase();
            if (cur.id && cur.id.length <= 40 && !/\\d{{5,}}/.test(cur.id)) {{
              parts.unshift("#" + cur.id.replace(/[^a-zA-Z0-9_-]/g, "\\\\$&"));
              break;
            }}
            const parent = cur.parentElement;
            if (parent) {{
              const sibs = Array.from(parent.children).filter(c => c.tagName === cur.tagName);
              if (sibs.length > 1) p += ":nth-of-type(" + (sibs.indexOf(cur) + 1) + ")";
            }}
            parts.unshift(p);
            cur = parent;
          }}
          return {{ matchBy: "css", selector: parts.join(" > ") || tag }};
        }}

        function makeStep(kind, patch) {{
          return Object.assign({{
            id: "rec_" + Date.now() + "_" + Math.floor(Math.random() * 10000),
            kind: kind,
            label: "",
            url: "",
            selector: "",
            matchBy: "css",
            text: "",
            clearFirst: true,
            pressEnter: false,
            ms: 1500,
            timeoutMs: 8000,
            scrollMode: "down",
            pixels: 500,
            key: ""
          }}, patch || {{}});
        }}

        function isTextInput(el) {{
          if (!el || el.nodeType !== 1) return false;
          const tag = (el.tagName || "").toLowerCase();
          if (tag === "textarea") return true;
          if (el.isContentEditable) return true;
          if (tag === "input") {{
            const t = (el.type || "text").toLowerCase();
            return !["button", "submit", "reset", "checkbox", "radio", "file", "image"].includes(t);
          }}
          return false;
        }}

        const lastTyped = new WeakMap();
        function emitTyped(el, pressEnter) {{
          if (!isTextInput(el)) return;
          const val = el.isContentEditable ? (el.innerText || "").trim() : String(el.value || "");
          if (!val && !pressEnter) return;
          const sig = val + "|" + (pressEnter ? "1" : "0");
          if (lastTyped.get(el) === sig) return;
          lastTyped.set(el, sig);
          const tgt = buildTarget(el, true);
          sendAsyncMessage("RocketOne:RecStep", makeStep("type", {{
            matchBy: tgt.matchBy,
            selector: tgt.selector,
            text: val,
            clearFirst: true,
            pressEnter: !!pressEnter
          }}));
        }}

        function onClick(ev) {{
          if (!ev.isTrusted) return;
          let el = ev.target;
          if (!el || el.nodeType !== 1) return;
          if (el.id === "__rocketone_rec_badge") return;
          if (isTextInput(el)) return;
          const clickable = el.closest("a,button,[role='button'],input[type='submit'],input[type='button'],label") || el;
          const prevOutline = clickable.style.outline;
          clickable.style.outline = "2px solid #22c55e";
          content.setTimeout(() => {{ try {{ clickable.style.outline = prevOutline; }} catch (e) {{}} }}, 420);
          const tgt = buildTarget(clickable, false);
          sendAsyncMessage("RocketOne:RecStep", makeStep("click", {{
            matchBy: tgt.matchBy,
            selector: tgt.selector
          }}));
        }}

        function onKeyDown(ev) {{
          if (!ev.isTrusted) return;
          if (ev.key === "Enter" && isTextInput(ev.target)) {{
            emitTyped(ev.target, true);
          }} else if (ev.key === "Escape") {{
            sendAsyncMessage("RocketOne:RecStep", makeStep("key", {{ key: "Escape" }}));
          }}
        }}

        function onBlur(ev) {{
          if (isTextInput(ev.target)) emitTyped(ev.target, false);
        }}

        let scrollStartY = content.scrollY || 0;
        let scrollTimer = null;
        function onScroll() {{
          if (scrollTimer) content.clearTimeout(scrollTimer);
          scrollTimer = content.setTimeout(() => {{
            const nowY = content.scrollY || 0;
            const dy = nowY - scrollStartY;
            scrollStartY = nowY;
            if (Math.abs(dy) >= 140) {{
              sendAsyncMessage("RocketOne:RecStep", makeStep("scroll", {{
                scrollMode: dy > 0 ? "down" : "up",
                pixels: Math.min(5000, Math.abs(Math.round(dy)))
              }}));
            }}
          }}, 650);
        }}

        doc.addEventListener("click", onClick, true);
        doc.addEventListener("keydown", onKeyDown, true);
        doc.addEventListener("blur", onBlur, true);
        content.addEventListener("scroll", onScroll, true);

        function onStop() {{
          try {{
            content.__rocketOneRecActive = false;
            content.clearInterval(badgeTimer);
            if (scrollTimer) content.clearTimeout(scrollTimer);
            doc.removeEventListener("click", onClick, true);
            doc.removeEventListener("keydown", onKeyDown, true);
            doc.removeEventListener("blur", onBlur, true);
            content.removeEventListener("scroll", onScroll, true);
            const b = doc.getElementById("__rocketone_rec_badge");
            if (b) b.remove();
            removeMessageListener("RocketOne:StopRec", onStop);
          }} catch (e) {{}}
        }}
        addMessageListener("RocketOne:StopRec", onStop);
      }} catch (e) {{}}
    }})();`;
  }}

  let isRecording = false;
  let lastRecordedUrl = "";
  const onRecStepMsg = (msg) => {{
    if (isRecording && msg && msg.data) {{
      postRecordedStep(msg.data);
    }}
  }};

  function ensureRecorderAttached() {{
    try {{
      const browser = win.gBrowser && win.gBrowser.selectedBrowser;
      if (!browser || !browser.messageManager) return;
      const curUrl = browser.currentURI ? String(browser.currentURI.spec || "") : "";
      if (/^https?:\/\//i.test(curUrl) && !curUrl.startsWith(baseUrl) && curUrl !== lastRecordedUrl) {{
        lastRecordedUrl = curUrl;
        postRecordedStep({{
          id: "rec_url_" + Date.now() + "_" + Math.floor(Math.random() * 10000),
          kind: "goto",
          label: "",
          url: curUrl,
          selector: "",
          matchBy: "css",
          text: "",
          clearFirst: false,
          pressEnter: false,
          ms: 1500,
          timeoutMs: 8000,
          scrollMode: "down",
          pixels: 500,
          key: ""
        }});
      }}
      const script = buildRecorderFrameScript();
      browser.messageManager.loadFrameScript(
        "data:application/javascript;charset=utf-8," + encodeURIComponent(script),
        false
      );
    }} catch (e) {{}}
  }}

  win.addEventListener("keydown", (ev) => {{
    if (ev.key === "F8" && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {{
      ev.preventDefault();
      ev.stopPropagation();
      win.fetch(baseUrl + "/api/automation/hotkey", {{
        method: "POST",
        headers: {{ "X-RocketOne-Token": apiToken }}
      }}).catch(() => {{}});
    }}
  }}, true);

  let activeAbort = null;
  let stopping = false;
  win.addEventListener("unload", () => {{
    stopping = true;
    try {{ if (activeAbort) activeAbort.abort(); }} catch (e) {{}}
  }}, {{ once: true }});

  (async function pollLoop() {{
    while (!win.closed && !stopping) {{
      try {{
        activeAbort = new win.AbortController();
        const url =
          baseUrl +
          "/api/automation/poll?profile=" +
          encodeURIComponent(profileId) +
          "&rec=" +
          (isRecording ? "1" : "0");
        const resp = await win.fetch(url, {{
          headers: {{ "X-RocketOne-Token": apiToken }},
          signal: activeAbort.signal
        }});
        activeAbort = null;
        if (stopping || win.closed) break;
        if (resp.ok) {{
          const data = await resp.json();
          const wantRec = !!(data && data.recording);
          if (wantRec && !isRecording) {{
            isRecording = true;
            lastRecordedUrl = "";
            try {{ win.messageManager.addMessageListener("RocketOne:RecStep", onRecStepMsg); }} catch (e) {{}}
            ensureRecorderAttached();
          }} else if (wantRec && isRecording) {{
            ensureRecorderAttached();
          }} else if (!wantRec && isRecording) {{
            isRecording = false;
            lastRecordedUrl = "";
            try {{ win.messageManager.removeMessageListener("RocketOne:RecStep", onRecStepMsg); }} catch (e) {{}}
            try {{ win.messageManager.broadcastAsyncMessage("RocketOne:StopRec", {{}}); }} catch (e) {{}}
          }}
          if (data && data.cmdId && data.step) {{
            await executeStep(data.cmdId, data.step);
          }}
        }} else {{
          await new Promise((r) => win.setTimeout(r, 1500));
        }}
      }} catch (e) {{
        activeAbort = null;
        if (stopping || win.closed) break;
        await new Promise((r) => win.setTimeout(r, 1500));
      }}
    }}
  }})();
}}
"##
    );
    let cfg_path = install_dir.join("rocketone.cfg");
    if fs::read_to_string(&cfg_path).ok().as_deref() != Some(rocketone_cfg.as_str()) {
        let _ = fs::write(&cfg_path, rocketone_cfg);
    }
}

pub fn launch_camoufox_profile(
    profile: &BrowserProfile,
    cfg: &AppConfig,
    local_proxy_port: u16,
) -> Result<Child, String> {
    let exe = find_camoufox_exe()
        .ok_or_else(|| "Движок Camoufox не установлен. Скачайте его в мастере настройки.".to_string())?;

    let (pdir, speeddial_url) = prepare_profile_files(profile, cfg, local_proxy_port)?;
    install_camoufox_autoconfig(&exe, &speeddial_url);
    let fp = &profile.fingerprint;
    let engine_ver = extract_engine_version(cfg.installed_camoufox_version.as_deref());
    let synced_ua = if fp.custom_user_agent && !fp.user_agent.trim().is_empty() {
        fp.user_agent.trim().to_string()
    } else {
        sync_ua_to_engine(&fp.user_agent, &engine_ver)
    };

    let mut camou_map = serde_json::Map::new();
    camou_map.insert("navigator.userAgent".into(), serde_json::json!(synced_ua));
    camou_map.insert("navigator.platform".into(), serde_json::json!(fp.platform));
    if !fp.oscpu.trim().is_empty() {
        camou_map.insert("navigator.oscpu".into(), serde_json::json!(fp.oscpu));
    }
    camou_map.insert("navigator.hardwareConcurrency".into(), serde_json::json!(fp.cpu_cores));
    camou_map.insert("navigator.language".into(), serde_json::json!(fp.language));
    camou_map.insert("navigator.languages".into(), serde_json::json!([fp.language, "en-US", "en"]));
    camou_map.insert("screen.width".into(), serde_json::json!(fp.screen_width));
    camou_map.insert("screen.height".into(), serde_json::json!(fp.screen_height));
    camou_map.insert("screen.availWidth".into(), serde_json::json!(fp.screen_width));
    camou_map.insert("screen.availHeight".into(), serde_json::json!(fp.screen_height.saturating_sub(40)));
    if fp.device_pixel_ratio > 0.5 {
        camou_map.insert("window.devicePixelRatio".into(), serde_json::json!(fp.device_pixel_ratio));
    }
    camou_map.insert("timezone".into(), serde_json::json!(fp.timezone));
    camou_map.insert("webGl:vendor".into(), serde_json::json!(fp.webgl_vendor));
    camou_map.insert("webGl:renderer".into(), serde_json::json!(fp.webgl_renderer));
    camou_map.insert("canvas:aaOffset".into(), serde_json::json!(fp.canvas_offset));
    if let (Some(lat), Some(lon)) = (fp.geo_latitude, fp.geo_longitude) {
        camou_map.insert("geolocation:latitude".into(), serde_json::json!(lat));
        camou_map.insert("geolocation:longitude".into(), serde_json::json!(lon));
        camou_map.insert("geolocation:accuracy".into(), serde_json::json!(45.0));
    }
    if let Some(ip) = fp.webrtc_ip.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        camou_map.insert("webrtc:ipv4".into(), serde_json::json!(ip));
    }
    let camou_config = serde_json::Value::Object(camou_map);

    let has_saved_session = pdir.join("sessionstore.jsonlz4").exists()
        || pdir.join("sessionstore-backups").join("recovery.jsonlz4").exists();

    let mut cmd = Command::new(&exe);
    cmd.args(["-profile", &pdir.to_string_lossy(), "-no-remote"]);
    if !has_saved_session {
        cmd.arg(&speeddial_url);
    }
    if profile.id != "__default__" {
        cmd.env("CAMOU_CONFIG_1", camou_config.to_string());
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    cmd.spawn()
        .map_err(|e| format!("Ошибка запуска Camoufox ({}): {e}", exe.display()))
}
