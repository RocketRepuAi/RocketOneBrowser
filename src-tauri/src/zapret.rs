use crate::config::{zapret_backup_dir, zapret_dir, AppConfig};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const GITHUB_LATEST_RELEASE_URL: &str =
    "https://api.github.com/repos/flowseal/zapret-discord-youtube/releases/latest";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ZapretReleaseInfo {
    pub tag_name: String,
    pub name: String,
    pub published_at: Option<String>,
    pub zip_url: Option<String>,
    pub html_url: String,
    pub installed_version: Option<String>,
    pub update_available: bool,
    pub has_backup: bool,
}

#[derive(Debug, Deserialize)]
struct GhRelease {
    tag_name: String,
    name: Option<String>,
    published_at: Option<String>,
    html_url: String,
    assets: Vec<GhAsset>,
}

#[derive(Debug, Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Debug, Clone)]
pub struct ParsedStrategy {
    pub executable: PathBuf,
    pub working_dir: PathBuf,
    pub args: Vec<String>,
}

pub fn is_zapret_installed() -> bool {
    let dir = zapret_dir();
    if !dir.exists() {
        return false;
    }
    let bin = dir.join("bin");
    (bin.join("winws2.exe").exists() || bin.join("winws.exe").exists())
        && !list_strategies().is_empty()
}

pub fn has_backup() -> bool {
    let dir = zapret_backup_dir();
    dir.exists() && (dir.join("bin").join("winws2.exe").exists() || dir.join("bin").join("winws.exe").exists())
}

pub fn list_strategies() -> Vec<String> {
    let dir = zapret_dir();
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };

    let mut items: Vec<String> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let path = e.path();
            if path.is_file() {
                let name = path.file_name()?.to_string_lossy().to_string();
                let lower = name.to_lowercase();
                if lower.ends_with(".bat") && lower != "service.bat" {
                    return Some(name);
                }
            }
            None
        })
        .collect();

    // Sort with popular defaults near the top
    items.sort_by(|a, b| {
        let rank = |s: &str| -> u8 {
            let l = s.to_lowercase();
            if l == "general.bat" {
                0
            } else if l == "general (alt).bat" {
                1
            } else if l == "general (fake tls auto).bat" {
                2
            } else if l.starts_with("general (alt") {
                3
            } else if l.starts_with("general (fake tls") {
                4
            } else {
                5
            }
        };
        rank(a).cmp(&rank(b)).then_with(|| a.cmp(b))
    });

    items
}

/// Ensures user list files exist and are non-empty, matching service.bat :load_user_lists
pub fn ensure_user_lists(root: &Path) {
    let lists_dir = root.join("lists");
    let _ = fs::create_dir_all(&lists_dir);

    let files = [
        ("ipset-exclude-user.txt", "203.0.113.113/32\n"),
        (
            "list-general-user.txt",
            "# Never leave this file empty\ndomain.example.abc\n",
        ),
        ("list-exclude-user.txt", "domain.example.abc\n"),
    ];

    for (name, default_content) in files {
        let p = lists_dir.join(name);
        let needs_init = match fs::metadata(&p) {
            Ok(m) => m.len() == 0,
            Err(_) => true,
        };
        if needs_init {
            let _ = fs::write(&p, default_content);
        }
    }
}

/// Computes YoutubeWSOptions and YoutubeWSProfile matching zapret v2.0 service.bat
fn youtube_ws_vars(mode: &str) -> (String, String) {
    let (actions, extra) = match mode {
        "disabled" => return (String::new(), String::new()),
        "ws-fake" => (
            "--lua-desync=fake:blob=gz:tcp_seq=-10000:tcp_ack=-66000:ip_id=zero:repeats=5 --lua-desync=multidisorder:pos=1,midsld:ip_id=zero",
            Some("--blob=gz:0x00000000"),
        ),
        "ws-disorder2" => (
            "--lua-desync=multidisorder:pos=1,sld+2,midsld+2,endhost-3:ip_id=zero",
            None,
        ),
        _ => (
            "--lua-desync=multidisorder:pos=1,midsld-1:ip_id=zero",
            None,
        ),
    };

    let mut opts = String::from(
        r#"--wf-tcp-empty=1 --ipcache-hostname=1 --lua-init=@"..\lua\wssize-compensate.lua" --lua-init=@"..\lua\wssize-retry.lua""#,
    );
    if let Some(ex) = extra {
        opts.push(' ');
        opts.push_str(ex);
    }

    let profile = format!(
        "--name=GooglevideoWS --filter-tcp=443 --hostlist-domains=googlevideo.com --payload=all --in-range=-s1 --lua-desync=wssize_first_retry --lua-desync=wssize_compensate --in-range=x --lua-desync=wssize:wsize=1:scale=1 --payload=tls_client_hello {actions} --new"
    );

    (opts, profile)
}

/// Parses a zapret .bat strategy file (supports both v1.x winws.exe and v2.x winws2.exe)
pub fn parse_strategy_bat(
    root: &Path,
    strategy_name: &str,
    cfg: &AppConfig,
) -> Result<ParsedStrategy, String> {
    let bat_path = root.join(strategy_name);
    let raw = fs::read_to_string(&bat_path)
        .map_err(|e| format!("Не удалось прочитать стратегию {strategy_name}: {e}"))?;

    // Join cmd.exe line continuations (lines ending with ^)
    let mut logical_lines: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut continuing = false;

    for line in raw.lines() {
        let trimmed = line.trim();
        if continuing {
            if trimmed.is_empty() {
                continue;
            }
            if let Some(stripped) = trimmed.strip_suffix('^') {
                current.push(' ');
                current.push_str(stripped.trim_end());
                continuing = true;
            } else {
                current.push(' ');
                current.push_str(trimmed);
                logical_lines.push(std::mem::take(&mut current));
                continuing = false;
            }
        } else if trimmed.to_lowercase().starts_with("start ")
            && (trimmed.to_lowercase().contains("winws2.exe")
                || trimmed.to_lowercase().contains("winws.exe"))
        {
            if let Some(stripped) = trimmed.strip_suffix('^') {
                current = stripped.trim_end().to_string();
                continuing = true;
            } else {
                logical_lines.push(trimmed.to_string());
            }
        }
    }
    if continuing && !current.is_empty() {
        logical_lines.push(current);
    }

    let start_line = logical_lines
        .into_iter()
        .next()
        .ok_or_else(|| format!("В файле {strategy_name} не найдена команда запуска winws/winws2"))?;

    let bin_dir = root.join("bin");
    let lists_dir = root.join("lists");
    let lua_dir = root.join("lua");

    let sep = std::path::MAIN_SEPARATOR_STR;
    let bin_str = format!("{}{}", bin_dir.to_string_lossy(), sep);
    let lists_str = format!("{}{}", lists_dir.to_string_lossy(), sep);
    let lua_str = format!("{}{}", lua_dir.to_string_lossy(), sep);

    let game_range = if cfg.game_filter_enabled {
        "1024-65535"
    } else {
        "12"
    };

    let (yt_opts, yt_profile) = if lua_dir.join("wssize-compensate.lua").exists() {
        youtube_ws_vars(&cfg.youtube_ws_mode)
    } else {
        (String::new(), String::new())
    };

    let expanded = start_line
        .replace("%BIN%", &bin_str)
        .replace("%LISTS%", &lists_str)
        .replace("%LUA%", &lua_str)
        .replace("%GameFilterTCP%", game_range)
        .replace("%GameFilterUDP%", game_range)
        .replace("%GameFilter%", game_range)
        .replace("%YoutubeWSOptions%", &yt_opts)
        .replace("%YoutubeWSProfile%", &yt_profile);

    let tokens = tokenize_windows_args(&expanded);

    // Find the token ending with winws2.exe or winws.exe
    let exe_idx = tokens
        .iter()
        .position(|t| {
            let l = t.to_lowercase();
            l.ends_with("winws2.exe") || l.ends_with("winws.exe")
        })
        .ok_or_else(|| "Не удалось определить путь к winws.exe / winws2.exe".to_string())?;

    let executable = PathBuf::from(&tokens[exe_idx]);
    let args = tokens[exe_idx + 1..]
        .iter()
        .filter(|a| !a.is_empty())
        .cloned()
        .collect();

    Ok(ParsedStrategy {
        executable,
        working_dir: bin_dir,
        args,
    })
}

fn tokenize_windows_args(input: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;

    for ch in input.chars() {
        match ch {
            '"' => {
                in_quotes = !in_quotes;
            }
            c if c.is_whitespace() && !in_quotes => {
                if !current.is_empty() {
                    tokens.push(std::mem::take(&mut current));
                }
            }
            c => {
                current.push(c);
            }
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

#[cfg(target_os = "windows")]
const SERVICE_NAME: &str = "RocketOneZapret";

#[cfg(target_os = "windows")]
fn service_exists() -> bool {
    Command::new("sc")
        .args(["query", SERVICE_NAME])
        .creation_flags(CREATE_NO_WINDOW)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[cfg(target_os = "windows")]
fn format_win_cmdline(exe: &Path, args: &[String]) -> String {
    let mut parts = Vec::with_capacity(args.len() + 2);
    parts.push(format!("\"{}\"", exe.to_string_lossy()));
    // Flowseal v2.0.0+ (winws2.exe) requires --chdir as first arg when running as a Windows Service
    // so it changes working directory from System32 to bin/ before loading blobs.lua & WinDivert!
    if exe
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.eq_ignore_ascii_case("winws2.exe"))
        .unwrap_or(false)
    {
        parts.push("--chdir".to_string());
    }
    for a in args {
        if a.contains(' ') || a.contains('\t') {
            parts.push(format!("\"{}\"", a.replace('"', "\\\"")));
        } else {
            parts.push(a.clone());
        }
    }
    parts.join(" ")
}

#[cfg(target_os = "windows")]
fn wait_service_stopped(timeout_ms: u64) {
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(timeout_ms);
    while std::time::Instant::now() < deadline {
        let out = Command::new("sc")
            .args(["query", SERVICE_NAME])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        match out {
            Ok(o) => {
                let text = String::from_utf8_lossy(&o.stdout);
                if text.contains("STOPPED") || text.contains(": 1 ") || !o.status.success() {
                    return;
                }
            }
            Err(_) => return,
        }
        std::thread::sleep(std::time::Duration::from_millis(80));
    }
}

#[cfg(target_os = "windows")]
pub fn is_service_running() -> bool {
    Command::new("sc")
        .args(["query", SERVICE_NAME])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| {
            let text = String::from_utf8_lossy(&o.stdout);
            o.status.success() && (text.contains("RUNNING") || text.contains(": 4 "))
        })
        .unwrap_or(false)
}

#[cfg(not(target_os = "windows"))]
pub fn is_service_running() -> bool {
    false
}

#[cfg(target_os = "windows")]
fn is_service_stopped() -> bool {
    Command::new("sc")
        .args(["query", SERVICE_NAME])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| {
            let text = String::from_utf8_lossy(&o.stdout);
            !o.status.success() || text.contains("STOPPED") || text.contains(": 1 ")
        })
        .unwrap_or(true)
}

#[cfg(target_os = "windows")]
fn format_sc_error(out: &std::process::Output) -> String {
    let combined = format!(
        "{} {}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let code = out.status.code().unwrap_or(-1);
    if code == 1053 || combined.contains("1053") {
        "Код 1053: драйвер WinDivert или процесс winws2 не успел перезапуститься (повторите попытку или смените стратегию)".to_string()
    } else if code == 1056 || combined.contains("1056") {
        "Код 1056: экземпляр службы уже запущен".to_string()
    } else if code == 1061 || combined.contains("1061") {
        "Код 1061: служба ещё завершается (STOP_PENDING)".to_string()
    } else if code == 5 || combined.contains(" 5:") {
        "Код 5: отказано в доступе".to_string()
    } else {
        format!("Код ошибки SC: {code}")
    }
}

#[cfg(target_os = "windows")]
fn is_access_denied(out: &std::process::Output) -> bool {
    let code = out.status.code().unwrap_or(-1);
    if code == 5 {
        return true;
    }
    let combined = format!(
        "{} {}",
        String::from_utf8_lossy(&out.stdout).to_lowercase(),
        String::from_utf8_lossy(&out.stderr).to_lowercase()
    );
    combined.contains("access is denied")
        || combined.contains("отказано в доступе")
        || combined.contains("error 5")
        || combined.contains("ошибка 5")
}

/// Starts Zapret using the `RocketOneZapret` Windows service.
/// First time ever: asks UAC ONCE to register the service, write the exact unmangled `ImagePath`
/// in the registry, and grant Interactive + Authenticated Users (`IU`, `AU`) config/start/stop rights.
/// Every subsequent ON/OFF/strategy switch runs as a normal user with ZERO UAC prompts!
pub fn start_zapret_service(strategy_name: &str, cfg: &AppConfig) -> Result<(), String> {
    let root = zapret_dir();
    ensure_user_lists(&root);

    let parsed = parse_strategy_bat(&root, strategy_name, cfg)?;
    if !parsed.executable.exists() {
        return Err(format!(
            "Исполняемый файл не найден: {}",
            parsed.executable.display()
        ));
    }

    #[cfg(target_os = "windows")]
    {
        let bin_path = format_win_cmdline(&parsed.executable, &parsed.args);
        let mut need_elevated_setup = !service_exists();

        if !need_elevated_setup {
            // Ensure service is completely STOPPED (handles RUNNING and STOP_PENDING states!)
            if !is_service_stopped() {
                if is_service_running() {
                    let stop_out = Command::new("sc")
                        .args(["stop", SERVICE_NAME])
                        .creation_flags(CREATE_NO_WINDOW)
                        .output();
                    if let Ok(ref o) = stop_out {
                        if is_access_denied(o) {
                            need_elevated_setup = true;
                        }
                    }
                }
                if !need_elevated_setup {
                    wait_service_stopped(3000);
                }
            }
            if !need_elevated_setup {
                // Update strategy binPath directly via Rust Command (proper Win32 argv quoting, ZERO UAC)
                let cfg_out = Command::new("sc")
                    .args(["config", SERVICE_NAME, "binPath=", &bin_path])
                    .creation_flags(CREATE_NO_WINDOW)
                    .output()
                    .map_err(|e| format!("Ошибка sc config: {e}"))?;

                if is_access_denied(&cfg_out) {
                    need_elevated_setup = true;
                } else if !cfg_out.status.success() {
                    return Err(format!(
                        "Не удалось обновить параметры службы Zapret ({})",
                        format_sc_error(&cfg_out)
                    ));
                } else {
                    // Retry up to 3 times on transient Error 1053 / 1061 (WinDivert driver still unloading after quick OFF->ON)
                    let mut last_err = String::new();
                    for attempt in 0..3 {
                        let start_out = Command::new("sc")
                            .args(["start", SERVICE_NAME])
                            .creation_flags(CREATE_NO_WINDOW)
                            .output()
                            .map_err(|e| format!("Ошибка sc start: {e}"))?;

                        if start_out.status.success() {
                            for _ in 0..10 {
                                if is_service_running() {
                                    return Ok(());
                                }
                                std::thread::sleep(std::time::Duration::from_millis(150));
                            }
                            last_err = "Служба Zapret запустилась, но процесс winws2 сразу завершился. Попробуйте другую стратегию.".to_string();
                        } else if is_access_denied(&start_out) {
                            need_elevated_setup = true;
                            break;
                        } else {
                            let code = start_out.status.code().unwrap_or(-1);
                            let out_txt = String::from_utf8_lossy(&start_out.stdout);
                            // 1056 = already running
                            if (code == 1056 || out_txt.contains("1056")) && is_service_running() {
                                return Ok(());
                            }
                            last_err = format!(
                                "Служба Zapret не запустилась ({})",
                                format_sc_error(&start_out)
                            );
                        }

                        if attempt < 2 {
                            // Brief cooldown for WinDivert kernel driver to finish unloading before retry
                            let _ = Command::new("sc")
                                .args(["stop", SERVICE_NAME])
                                .creation_flags(CREATE_NO_WINDOW)
                                .stdout(Stdio::null())
                                .stderr(Stdio::null())
                                .status();
                            wait_service_stopped(1500);
                            std::thread::sleep(std::time::Duration::from_millis(550));
                        }
                    }

                    if !need_elevated_setup {
                        return Err(last_err);
                    }
                }
            }
        }

        if !need_elevated_setup {
            return Ok(());
        }

        // One-time elevated service installation:
        // Write ImagePath via Registry Set-ItemProperty so PowerShell NEVER strips inner quotes!
        let bin_ps = bin_path.replace('\'', "''");
        let log_path = crate::config::app_data_dir().join("zapret_service_setup.log");
        let log_ps = log_path.to_string_lossy().replace('\'', "''");
        let setup_ps = format!(
            "$ErrorActionPreference = 'Continue'\r\n\
             $binPath = '{bin_ps}'\r\n\
             $logFile = '{log_ps}'\r\n\
             netsh interface tcp set global timestamps=enabled | Out-Null\r\n\
             sc.exe stop {SERVICE_NAME} | Out-Null\r\n\
             Start-Sleep -Milliseconds 600\r\n\
             sc.exe delete {SERVICE_NAME} | Out-Null\r\n\
             Start-Sleep -Milliseconds 400\r\n\
             $r1 = sc.exe create {SERVICE_NAME} binPath= 'placeholder' start= demand DisplayName= 'RocketOne Zapret' 2>&1\r\n\
             Set-ItemProperty -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\{SERVICE_NAME}' -Name 'ImagePath' -Value $binPath\r\n\
             $r2 = sc.exe sdset {SERVICE_NAME} 'D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCDCLCSWRPWPDTLOCRRC;;;IU)(A;;CCDCLCSWRPWPDTLOCRRC;;;AU)' 2>&1\r\n\
             $r3 = sc.exe start {SERVICE_NAME} 2>&1\r\n\
             @($r1, $r2, $r3) | Out-File -FilePath $logFile -Encoding utf8\r\n"
        );

        let script_path = crate::config::app_data_dir().join("setup_zapret_service.ps1");
        fs::write(&script_path, setup_ps)
            .map_err(|e| format!("Не удалось подготовить скрипт службы: {e}"))?;
        let sp = script_path.to_string_lossy().replace('\'', "''");

        let status = Command::new("powershell")
            .args([
                "-NoProfile",
                "-WindowStyle",
                "Hidden",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &format!(
                    "Start-Process powershell -ArgumentList @('-NoProfile','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File','{sp}') -Verb RunAs -WindowStyle Hidden -Wait"
                ),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|e| format!("Ошибка установки службы Zapret: {e}"))?;

        let _ = fs::remove_file(&script_path);
        let setup_log = fs::read_to_string(&log_path).unwrap_or_default();
        let _ = fs::remove_file(&log_path);

        if !status.success() {
            return Err("Установка службы Zapret отменена в окне UAC".to_string());
        }

        // Wait up to 2.5s for service to report RUNNING
        for _ in 0..12 {
            if is_service_running() {
                return Ok(());
            }
            std::thread::sleep(std::time::Duration::from_millis(200));
        }

        if service_exists() {
            let err_line = setup_log
                .lines()
                .find(|l| {
                    let lo = l.to_lowercase();
                    lo.contains("failed") || lo.contains("error") || lo.contains("ошибка")
                })
                .map(|s| s.trim())
                .unwrap_or("");
            if err_line.is_empty() {
                Err("Служба Zapret установлена, но процесс winws2 сразу завершился. Попробуйте другую стратегию.".to_string())
            } else {
                Err(format!("Служба Zapret не запустилась: {err_line}"))
            }
        } else {
            Err("Не удалось зарегистрировать службу Zapret (проверьте права администратора)".to_string())
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = parsed;
        Ok(())
    }
}

pub fn stop_zapret_service() {
    #[cfg(target_os = "windows")]
    {
        if service_exists() {
            if !is_service_running() {
                return;
            }
            let _ = Command::new("sc")
                .args(["stop", SERVICE_NAME])
                .creation_flags(CREATE_NO_WINDOW)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            wait_service_stopped(2500);
            return;
        }
        for exe in ["winws2.exe", "winws.exe"] {
            let _ = Command::new("taskkill")
                .args(["/F", "/IM", exe])
                .creation_flags(CREATE_NO_WINDOW)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
}

const GITHUB_WEB_LATEST_RELEASE_URL: &str =
    "https://github.com/flowseal/zapret-discord-youtube/releases/latest";

pub async fn fetch_latest_release(
    installed_version: Option<String>,
) -> Result<ZapretReleaseInfo, String> {
    let client = reqwest::Client::builder()
        .user_agent("ZapretOne/1.0")
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    // Try GitHub REST API first; if rate-limited (403/429 on shared Cloudflare WARP IPs),
    // transparently fall back to the rate-limit-free web /releases/latest redirect.
    if let Ok(resp) = client.get(GITHUB_LATEST_RELEASE_URL).send().await {
        if resp.status().is_success() {
            if let Ok(rel) = resp.json::<GhRelease>().await {
                let zip_url = rel
                    .assets
                    .iter()
                    .find(|a| a.name.to_lowercase().ends_with(".zip"))
                    .map(|a| a.browser_download_url.clone());

                let update_available = match &installed_version {
                    Some(v) => v != &rel.tag_name,
                    None => true,
                };

                return Ok(ZapretReleaseInfo {
                    tag_name: rel.tag_name.clone(),
                    name: rel.name.unwrap_or(rel.tag_name),
                    published_at: rel.published_at,
                    zip_url,
                    html_url: rel.html_url,
                    installed_version,
                    update_available,
                    has_backup: has_backup(),
                });
            }
        }
    }

    // Fallback: follow https://github.com/flowseal/zapret-discord-youtube/releases/latest
    // which redirects to .../releases/tag/<TAG> with no 60 req/hr API rate limit.
    let web_resp = client
        .get(GITHUB_WEB_LATEST_RELEASE_URL)
        .send()
        .await
        .map_err(|e| format!("Не удалось проверить релиз на GitHub: {e}"))?;

    if !web_resp.status().is_success() {
        return Err(format!(
            "GitHub вернул статус {} при проверке релизов",
            web_resp.status()
        ));
    }

    let final_url = web_resp.url().to_string();
    let tag_name = final_url
        .split("/releases/tag/")
        .nth(1)
        .map(|s| s.split(['?', '#']).next().unwrap_or(s).trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Не удалось определить тег последнего релиза на GitHub".to_string())?;

    // Discover exact .zip asset URL from expanded_assets HTML, or use standard naming
    let expanded_url = format!(
        "https://github.com/flowseal/zapret-discord-youtube/releases/expanded_assets/{tag_name}"
    );
    let mut zip_url = None;
    if let Ok(assets_resp) = client.get(&expanded_url).send().await {
        if let Ok(html) = assets_resp.text().await {
            for part in html.split("href=\"") {
                if let Some(href) = part.split('"').next() {
                    if href.contains("/releases/download/") && href.to_lowercase().ends_with(".zip")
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

    let zip_url = zip_url.or_else(|| {
        Some(format!(
            "https://github.com/Flowseal/zapret-discord-youtube/releases/download/{tag_name}/zapret-discord-youtube-{tag_name}.zip"
        ))
    });

    let update_available = match &installed_version {
        Some(v) => v != &tag_name,
        None => true,
    };

    Ok(ZapretReleaseInfo {
        tag_name: tag_name.clone(),
        name: tag_name,
        published_at: None,
        zip_url,
        html_url: final_url,
        installed_version,
        update_available,
        has_backup: has_backup(),
    })
}

pub async fn download_and_install_zapret<F>(
    zip_url: &str,
    on_progress: F,
) -> Result<(), String>
where
    F: Fn(u8),
{
    let client = reqwest::Client::builder()
        .user_agent("ZapretOne/1.0")
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let resp = client
        .get(zip_url)
        .send()
        .await
        .map_err(|e| format!("Ошибка скачивания архива zapret: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Сервер вернул ошибку {} при скачивании", resp.status()));
    }

    let total_size = resp.content_length().unwrap_or(0);
    let tmp_zip = crate::config::app_data_dir().join("zapret_download.zip");
    let mut file = File::create(&tmp_zip)
        .map_err(|e| format!("Не удалось создать временный файл: {e}"))?;

    let mut downloaded: u64 = 0;
    let mut stream = resp.bytes_stream();
    on_progress(5);

    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("Ошибка чтения потока загрузки: {e}"))?;
        file.write_all(&bytes)
            .map_err(|e| format!("Ошибка записи на диск: {e}"))?;
        downloaded += bytes.len() as u64;
        if total_size > 0 {
            let pct = ((downloaded as f64 / total_size as f64) * 75.0) as u8;
            on_progress(5 + pct.min(75));
        }
    }
    drop(file);
    on_progress(82);

    let target = zapret_dir();
    let backup = zapret_backup_dir();

    // Preserve user custom list files
    let mut preserved_lists: Vec<(String, Vec<u8>)> = Vec::new();
    let old_lists = target.join("lists");
    if old_lists.exists() {
        if let Ok(entries) = fs::read_dir(&old_lists) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.ends_with("-user.txt") {
                    if let Ok(data) = fs::read(entry.path()) {
                        preserved_lists.push((name, data));
                    }
                }
            }
        }
    }

    // Move existing zapret to backup
    if target.exists() {
        if backup.exists() {
            let _ = fs::remove_dir_all(&backup);
        }
        if fs::rename(&target, &backup).is_err() {
            let _ = fs::remove_dir_all(&target);
        }
    }

    fs::create_dir_all(&target)
        .map_err(|e| format!("Не удалось создать папку zapret: {e}"))?;

    // Extract ZIP
    extract_zip(&tmp_zip, &target)?;
    let _ = fs::remove_file(&tmp_zip);
    on_progress(95);

    // Restore user lists
    let new_lists = target.join("lists");
    let _ = fs::create_dir_all(&new_lists);
    for (name, data) in preserved_lists {
        let _ = fs::write(new_lists.join(name), data);
    }
    ensure_user_lists(&target);

    on_progress(100);
    Ok(())
}

fn extract_zip(zip_path: &Path, dest: &Path) -> Result<(), String> {
    let file = File::open(zip_path).map_err(|e| format!("Не удалось открыть архив: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Повреждённый ZIP-архив: {e}"))?;

    // Check if all entries share a single top-level directory
    let mut common_prefix: Option<String> = None;
    let mut all_have_prefix = true;
    for i in 0..archive.len() {
        if let Ok(entry) = archive.by_index(i) {
            let name = entry.name().replace('\\', "/");
            if let Some(first) = name.split('/').next() {
                if !first.is_empty() && name.contains('/') {
                    match &common_prefix {
                        None => common_prefix = Some(format!("{first}/")),
                        Some(p) if p == &format!("{first}/") => {}
                        _ => {
                            all_have_prefix = false;
                            break;
                        }
                    }
                } else {
                    all_have_prefix = false;
                    break;
                }
            }
        }
    }
    let strip_prefix = if all_have_prefix { common_prefix } else { None };

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Ошибка чтения файла в архиве: {e}"))?;
        let raw_name = entry.name().replace('\\', "/");
        let rel = match &strip_prefix {
            Some(p) => raw_name.strip_prefix(p.as_str()).unwrap_or(&raw_name),
            None => raw_name.as_str(),
        };
        if rel.is_empty() {
            continue;
        }

        // Prevent zip slip
        let out_path = dest.join(rel);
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
                .map_err(|e| format!("Ошибка создания файла {}: {e}", out_path.display()))?;
            io::copy(&mut entry, &mut out_file)
                .map_err(|e| format!("Ошибка распаковки {}: {e}", out_path.display()))?;
        }
    }
    Ok(())
}

pub fn rollback_zapret() -> Result<(), String> {
    let target = zapret_dir();
    let backup = zapret_backup_dir();
    if !backup.exists() {
        return Err("Резервная копия предыдущей версии не найдена".to_string());
    }
    if target.exists() {
        fs::remove_dir_all(&target)
            .map_err(|e| format!("Не удалось очистить текущую папку zapret: {e}"))?;
    }
    fs::rename(&backup, &target)
        .map_err(|e| format!("Не удалось восстановить резервную копию: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_tokenize_windows_args() {
        let line = r#"start "zapret: general" /min "C:\zapret\bin\winws2.exe" --name="Domain TLS" --hostlist="C:\zapret\lists\list-general.txt""#;
        let tokens = tokenize_windows_args(line);
        assert_eq!(tokens[0], "start");
        assert_eq!(tokens[1], "zapret: general");
        assert_eq!(tokens[3], r"C:\zapret\bin\winws2.exe");
        assert_eq!(tokens[4], "--name=Domain TLS");
        assert_eq!(tokens[5], r"--hostlist=C:\zapret\lists\list-general.txt");
    }
}
