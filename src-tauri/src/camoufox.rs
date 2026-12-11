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

/// Installs a lightweight NewTab WebExtension (`newtab@rocketone.app.xpi`) into the profile
/// so clicking `+` (New Tab) in Camoufox opens our synced customizable RocketOne Speed Dial.
fn install_newtab_extension(pdir: &Path) -> Result<(), String> {
    use zip::write::SimpleFileOptions;

    let ext_dir = pdir.join("extensions");
    fs::create_dir_all(&ext_dir)
        .map_err(|e| format!("Не удалось создать папку extensions: {e}"))?;
    let xpi_path = ext_dir.join("newtab@rocketone.app.xpi");
    let file = File::create(&xpi_path)
        .map_err(|e| format!("Не удалось создать newtab extension: {e}"))?;
    let mut writer = zip::ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

    let manifest = r#"{
  "manifest_version": 2,
  "name": "RocketOne New Tab",
  "version": "1.0.0",
  "description": "Synced RocketOne Speed Dial for New Tabs",
  "browser_specific_settings": {
    "gecko": {
      "id": "newtab@rocketone.app"
    }
  },
  "chrome_url_overrides": {
    "newtab": "newtab.html"
  },
  "permissions": [
    "http://127.0.0.1:47891/*"
  ]
}"#;

    // Inline script is blocked by Firefox extension CSP unless externalized to newtab.js,
    // so we split HTML and JS cleanly inside the XPI!
    let full_html = crate::speeddial_server::speeddial_page_html();
    let (html_head, script_part) = full_html
        .split_once("<script>")
        .unwrap_or((full_html.as_str(), ""));
    let js_code = script_part
        .split_once("</script>")
        .map(|(js, _)| js)
        .unwrap_or("");
    let ext_html = format!("{html_head}<script src=\"newtab.js\"></script>\n</body>\n</html>\n");

    writer
        .start_file("manifest.json", opts)
        .map_err(|e| e.to_string())?;
    writer
        .write_all(manifest.as_bytes())
        .map_err(|e| e.to_string())?;

    writer
        .start_file("newtab.html", opts)
        .map_err(|e| e.to_string())?;
    writer
        .write_all(ext_html.as_bytes())
        .map_err(|e| e.to_string())?;

    writer
        .start_file("newtab.js", opts)
        .map_err(|e| e.to_string())?;
    writer
        .write_all(js_code.as_bytes())
        .map_err(|e| e.to_string())?;

    writer.finish().map_err(|e| e.to_string())?;
    Ok(())
}

/// Injects Opera GX theme (`userChrome.css`), NewTab WebExtension, and proxy/privacy preferences (`user.js`).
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

    // 1. Install synced NewTab WebExtension so `+` opens RocketOne Speed Dial
    let _ = install_newtab_extension(&pdir);

    // 2. Opera GX-inspired userChrome.css + hide duplicate titlebar buttons inside embedded window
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

.titlebar-buttonbox-container,
.titlebar-spacer[type="post-tabs"],
#fxa-toolbar-menu-button {{
  display: none !important;
}}

#PersonalToolbar {{
  background-color: #0e1014 !important;
  border-bottom: 1px solid #1e2228 !important;
  padding: 2px 6px !important;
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

    // 3. user.js: enable userChrome.css, bookmarks bar, colored tab groups, synced homepage, and WebRTC/DNS protection
    let user_js = format!(
        r#"// Managed by RocketOne Browser
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);
user_pref("xpinstall.signatures.required", false);
user_pref("extensions.autoDisableScopes", 0);
user_pref("extensions.enabledScopes", 15);
user_pref("browser.startup.homepage", "{speeddial_url}");
user_pref("browser.startup.page", 1);
user_pref("browser.toolbars.bookmarks.visibility", "always");
user_pref("browser.tabs.groups.enabled", true);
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
    fs::write(pdir.join("user.js"), user_js)
        .map_err(|e| format!("Не удалось записать user.js: {e}"))?;

    Ok((pdir, speeddial_url))
}

/// Installs Firefox AutoConfig (`defaults/pref/autoconfig.js` + `rocketone.cfg`) in the Camoufox
/// install folder so clicking `+` or pressing Ctrl+T opens our synced RocketOne Speed Dial
/// AND clears `http://127.0.0.1:47891/` from the address bar automatically (`gInitialPages`).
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
    let _ = fs::write(pref_dir.join("autoconfig.js"), autoconfig_js);

    let url_no_slash = speeddial_url.trim_end_matches('/');
    let rocketone_cfg = format!(
        r#"// RocketOne AutoConfig — override New Tab (+) and hide localhost URL in address bar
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
      subject.addEventListener("DOMContentLoaded", function() {{
        if (subject.gInitialPages && Array.isArray(subject.gInitialPages)) {{
          if (!subject.gInitialPages.includes("{speeddial_url}")) {{
            subject.gInitialPages.push("{speeddial_url}");
          }}
          if (!subject.gInitialPages.includes("{url_no_slash}")) {{
            subject.gInitialPages.push("{url_no_slash}");
          }}
        }}
      }}, {{ once: true }});
    }} catch (e) {{}}
  }}, "chrome-document-global-created");
}} catch (e) {{}}
"#
    );
    let _ = fs::write(install_dir.join("rocketone.cfg"), rocketone_cfg);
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

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    cmd.spawn()
        .map_err(|e| format!("Ошибка запуска Camoufox ({}): {e}", exe.display()))
}
