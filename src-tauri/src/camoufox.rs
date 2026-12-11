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

const CAMOUFOX_WEB_LATEST: &str = "https://github.com/daijro/camoufox/releases/latest";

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

pub fn find_camoufox_exe() -> Option<PathBuf> {
    let root = camoufox_dir();
    if !root.exists() {
        return None;
    }
    let direct = root.join("camoufox.exe");
    if direct.exists() {
        return Some(direct);
    }
    if let Ok(entries) = fs::read_dir(&root) {
        for entry in entries.flatten() {
            let p = entry.path().join("camoufox.exe");
            if p.exists() {
                return Some(p);
            }
        }
    }
    None
}

pub fn is_camoufox_installed() -> bool {
    find_camoufox_exe().is_some()
}

pub fn generate_fingerprint(os_preset: &str) -> ProfileFingerprint {
    let mut rng = rand::thread_rng();
    let resolutions = [
        (1920, 1080),
        (2560, 1440),
        (1680, 1050),
        (1536, 864),
        (1440, 900),
    ];
    let (sw, sh) = resolutions[rng.gen_range(0..resolutions.len())];
    let cores_choices = [4, 6, 8, 12, 16];
    let cpu_cores = cores_choices[rng.gen_range(0..cores_choices.len())];
    let canvas_offset = rng.gen_range(-4..=4);

    match os_preset {
        "macos" => {
            let renderers = [
                ("Apple", "Apple M2"),
                ("Apple", "Apple M3"),
                ("Apple", "Apple M1 Pro"),
            ];
            let (vendor, renderer) = renderers[rng.gen_range(0..renderers.len())];
            ProfileFingerprint {
                os_preset: "macos".to_string(),
                user_agent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:135.0) Gecko/20100101 Firefox/135.0".to_string(),
                platform: "MacIntel".to_string(),
                screen_width: sw,
                screen_height: sh,
                cpu_cores,
                timezone: "Europe/Moscow".to_string(),
                language: "ru-RU".to_string(),
                webgl_vendor: vendor.to_string(),
                webgl_renderer: renderer.to_string(),
                canvas_offset,
            }
        }
        "linux" => {
            let renderers = [
                ("Mesa", "Mesa Intel(R) UHD Graphics 770"),
                ("AMD", "AMD Radeon RX 6700 XT (radeonsi, navi22)"),
            ];
            let (vendor, renderer) = renderers[rng.gen_range(0..renderers.len())];
            ProfileFingerprint {
                os_preset: "linux".to_string(),
                user_agent: "Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0".to_string(),
                platform: "Linux x86_64".to_string(),
                screen_width: sw,
                screen_height: sh,
                cpu_cores,
                timezone: "Europe/Moscow".to_string(),
                language: "ru-RU".to_string(),
                webgl_vendor: vendor.to_string(),
                webgl_renderer: renderer.to_string(),
                canvas_offset,
            }
        }
        _ => {
            let renderers = [
                (
                    "Google Inc. (NVIDIA)",
                    "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)",
                ),
                (
                    "Google Inc. (NVIDIA)",
                    "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)",
                ),
                (
                    "Google Inc. (AMD)",
                    "ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)",
                ),
                (
                    "Google Inc. (Intel)",
                    "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)",
                ),
            ];
            let (vendor, renderer) = renderers[rng.gen_range(0..renderers.len())];
            ProfileFingerprint {
                os_preset: "windows".to_string(),
                user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:135.0) Gecko/20100101 Firefox/135.0".to_string(),
                platform: "Win32".to_string(),
                screen_width: sw,
                screen_height: sh,
                cpu_cores,
                timezone: "Europe/Moscow".to_string(),
                language: "ru-RU".to_string(),
                webgl_vendor: vendor.to_string(),
                webgl_renderer: renderer.to_string(),
                canvas_offset,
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

    let expanded_url = format!(
        "https://github.com/daijro/camoufox/releases/expanded_assets/{tag_name}"
    );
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

    let update_available = match &installed_version {
        Some(v) => v != &tag_name,
        None => true,
    };

    Ok(CamoufoxReleaseInfo {
        tag_name,
        zip_url,
        html_url: final_url,
        installed_version,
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

/// Injects Opera GX theme (`userChrome.css`), Speed Dial homepage (`speeddial.html`),
/// and proxy/privacy preferences (`user.js`) into the profile directory.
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

    // 1. Custom Opera GX-inspired Speed Dial HTML
    let bg_css = match cfg.background_preset.as_str() {
        "custom" => {
            if let Some(data_url) = &cfg.custom_bg_data_url {
                format!(
                    "background: linear-gradient(rgba(11,12,14,0.68), rgba(11,12,14,0.82)), url('{data_url}') center/cover no-repeat fixed;"
                )
            } else {
                format!("background: radial-gradient(circle at 25% 18%, {accent}2e 0%, #0b0c0e 58%);")
            }
        }
        "grid" => format!(
            "background-color: #0b0c0e; background-image: linear-gradient({accent}1c 1px, transparent 1px), linear-gradient(90deg, {accent}1c 1px, transparent 1px); background-size: 38px 38px;"
        ),
        "obsidian" => "background: radial-gradient(circle at 50% 0%, #1d2024 0%, #090a0b 70%);".to_string(),
        "waves" => format!(
            "background: radial-gradient(ellipse at 50% 110%, {accent}44 0%, #0d0e11 55%, #090a0c 100%);"
        ),
        _ => format!(
            "background: radial-gradient(circle at 20% 25%, {accent}33 0%, transparent 45%), radial-gradient(circle at 80% 75%, {accent}22 0%, #0b0c0e 60%);"
        ),
    };

    let net_label = match profile.network_mode.as_str() {
        "zapretone" => "ZapretOne",
        "custom" => "Свой прокси",
        _ => "Прямое подключение",
    };

    let speeddial_html = format!(
        r#"<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<title>RocketOne — {profile_name}</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23{accent_hex}' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z'/%3E%3Cpath d='m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z'/%3E%3Cpath d='M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0'/%3E%3Cpath d='M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5'/%3E%3C/svg%3E" />
<style>
  :root {{ --accent: {accent}; }}
  * {{ box-sizing: border-box; margin: 0; padding: 0; font-family: "Segoe UI", system-ui, sans-serif; }}
  body {{
    min-height: 100vh;
    color: #f1f3f1;
    {bg_css}
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 36px 24px;
  }}
  .top-badge {{
    position: fixed; top: 18px; right: 22px;
    display: flex; align-items: center; gap: 10px;
    background: rgba(15,17,19,0.82);
    border: 1px solid color-mix(in srgb, var(--accent) 45%, #2a2e33);
    padding: 7px 14px; border-radius: 999px; font-size: 12px; color: #d6dbd6;
    backdrop-filter: blur(10px);
  }}
  .dot {{ width: 8px; height: 8px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 10px var(--accent); }}
  .brand {{ font-size: 28px; font-weight: 800; letter-spacing: 0.04em; margin-bottom: 22px; }}
  .brand span {{ color: var(--accent); }}
  .search-form {{
    width: 100%; max-width: 560px; margin-bottom: 34px;
  }}
  .search-input {{
    width: 100%; padding: 14px 20px; border-radius: 12px;
    background: rgba(18, 20, 23, 0.88);
    border: 1px solid color-mix(in srgb, var(--accent) 40%, #2c3036);
    color: #fff; font-size: 15px; outline: none;
    transition: border-color .2s, box-shadow .2s;
  }}
  .search-input:focus {{
    border-color: var(--accent);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 22%, transparent);
  }}
  .grid {{
    display: grid; grid-template-columns: repeat(4, minmax(120px, 150px)); gap: 16px;
  }}
  .tile {{
    position: relative;
    height: 92px;
    border-radius: 8px;
    clip-path: polygon(14px 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%, 0 14px);
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
    text-decoration: none; color: #fff; font-weight: 600; font-size: 13px;
    border: 1px solid rgba(255,255,255,0.12);
    transition: transform .15s ease, filter .15s ease;
  }}
  .tile:hover {{ transform: translateY(-3px); filter: brightness(1.12); }}
  .sub {{ font-size: 11px; opacity: 0.78; font-weight: 400; }}
</style>
</head>
<body>
  <div class="top-badge">
    <span class="dot"></span>
    <strong>{profile_name}</strong>
    <span>•</span>
    <span>{tag}</span>
    <span>•</span>
    <span>{net_label}</span>
  </div>
  <div class="brand">ROCKET<span>ONE</span></div>
  <form class="search-form" action="https://www.google.com/search" method="GET">
    <input class="search-input" name="q" placeholder="Найти в интернете или введите адрес..." autofocus />
  </form>
  <div class="grid">
    <a class="tile" href="https://www.youtube.com" style="background:linear-gradient(135deg,#c91e1e,#7a0f0f)">YouTube<span class="sub">youtube.com</span></a>
    <a class="tile" href="https://discord.com/app" style="background:linear-gradient(135deg,#5865f2,#343ca8)">Discord<span class="sub">discord.com</span></a>
    <a class="tile" href="https://www.twitch.tv" style="background:linear-gradient(135deg,#7c3aed,#4c1d95)">Twitch<span class="sub">twitch.tv</span></a>
    <a class="tile" href="https://www.reddit.com" style="background:linear-gradient(135deg,#ea580c,#9a3412)">Reddit<span class="sub">reddit.com</span></a>
    <a class="tile" href="https://www.speedtest.net" style="background:linear-gradient(135deg,#1f2937,#0f172a)">Speedtest<span class="sub">speedtest.net</span></a>
    <a class="tile" href="https://github.com" style="background:linear-gradient(135deg,#27272a,#18181b)">GitHub<span class="sub">github.com</span></a>
    <a class="tile" href="https://browserleaks.com" style="background:linear-gradient(135deg,{accent},#2d361d)">BrowserLeaks<span class="sub">Проверка отпечатка</span></a>
    <a class="tile" href="https://whoer.net" style="background:linear-gradient(135deg,#0f766e,#115e59)">Whoer<span class="sub">Проверка IP</span></a>
  </div>
</body>
</html>
"#,
        profile_name = profile.name,
        tag = profile.tag,
        net_label = net_label,
        accent = accent,
        accent_hex = accent.trim_start_matches('#'),
        bg_css = bg_css
    );

    let speeddial_path = pdir.join("speeddial.html");
    fs::write(&speeddial_path, speeddial_html)
        .map_err(|e| format!("Не удалось записать speeddial.html: {e}"))?;

    // 2. Opera GX-inspired userChrome.css for Camoufox chrome UI
    let user_chrome_css = format!(
        r#"/* RocketOne GX Theme */
:root {{
  --rocket-accent: {accent};
  --toolbar-bgcolor: #111316 !important;
  --lwt-accent-color: #0b0c0e !important;
  --toolbar-field-background-color: #181b20 !important;
  --toolbar-field-border-color: color-mix(in srgb, var(--rocket-accent) 40%, #2a2e34) !important;
  --toolbar-field-focus-border-color: var(--rocket-accent) !important;
  --tab-selected-bgcolor: #171a1e !important;
}}

#navigator-toolbox {{
  border-top: 2px solid var(--rocket-accent) !important;
  border-bottom: 1px solid color-mix(in srgb, var(--rocket-accent) 35%, #23272c) !important;
  background-color: #0b0c0e !important;
}}

.tabbrowser-tab[selected="true"] .tab-background {{
  border-top: 2px solid var(--rocket-accent) !important;
  border-left: 1px solid color-mix(in srgb, var(--rocket-accent) 45%, transparent) !important;
  border-right: 1px solid color-mix(in srgb, var(--rocket-accent) 45%, transparent) !important;
  border-radius: 6px 6px 0 0 !important;
  box-shadow: 0 -2px 12px color-mix(in srgb, var(--rocket-accent) 25%, transparent) !important;
}}

#urlbar-background {{
  border-radius: 8px !important;
}}
"#
    );
    fs::write(chrome_dir.join("userChrome.css"), user_chrome_css)
        .map_err(|e| format!("Не удалось записать userChrome.css: {e}"))?;

    // 3. user.js: enable custom chrome CSS + route through RocketOne local proxy router
    let speeddial_url = format!(
        "file:///{}",
        speeddial_path.to_string_lossy().replace('\\', "/")
    );
    let user_js = format!(
        r#"// Managed by RocketOne Browser
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);
user_pref("browser.startup.homepage", "{speeddial_url}");
user_pref("browser.startup.page", 1);
user_pref("network.proxy.type", 1);
user_pref("network.proxy.http", "127.0.0.1");
user_pref("network.proxy.http_port", {local_proxy_port});
user_pref("network.proxy.ssl", "127.0.0.1");
user_pref("network.proxy.ssl_port", {local_proxy_port});
user_pref("network.proxy.share_proxy_settings", true);
user_pref("network.proxy.no_proxies_on", "localhost, 127.0.0.1");
user_pref("media.peerconnection.ice.proxy_only_if_behind_proxy", true);
user_pref("browser.shell.checkDefaultBrowser", false);
"#
    );
    fs::write(pdir.join("user.js"), user_js)
        .map_err(|e| format!("Не удалось записать user.js: {e}"))?;

    Ok((pdir, speeddial_url))
}

pub fn launch_camoufox_profile(
    profile: &BrowserProfile,
    cfg: &AppConfig,
    local_proxy_port: u16,
) -> Result<Child, String> {
    let exe = find_camoufox_exe()
        .ok_or_else(|| "Движок Camoufox не установлен. Скачайте его в мастере настройки.".to_string())?;

    let (pdir, speeddial_url) = prepare_profile_files(profile, cfg, local_proxy_port)?;
    let fp = &profile.fingerprint;

    let camou_config = serde_json::json!({
        "navigator.userAgent": fp.user_agent,
        "navigator.platform": fp.platform,
        "navigator.hardwareConcurrency": fp.cpu_cores,
        "navigator.language": fp.language,
        "navigator.languages": [fp.language, "en-US", "en"],
        "screen.width": fp.screen_width,
        "screen.height": fp.screen_height,
        "screen.availWidth": fp.screen_width,
        "screen.availHeight": fp.screen_height.saturating_sub(40),
        "window.outerWidth": fp.screen_width.min(1440),
        "window.outerHeight": fp.screen_height.min(900),
        "timezone": fp.timezone,
        "webGl:vendor": fp.webgl_vendor,
        "webGl:renderer": fp.webgl_renderer,
        "canvas:aaOffset": fp.canvas_offset
    });

    let mut cmd = Command::new(&exe);
    cmd.args([
        "-profile",
        &pdir.to_string_lossy(),
        "-no-remote",
        &speeddial_url,
    ])
    .env("CAMOU_CONFIG_1", camou_config.to_string())
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::null());

    cmd.spawn()
        .map_err(|e| format!("Ошибка запуска Camoufox ({}): {e}", exe.display()))
}
