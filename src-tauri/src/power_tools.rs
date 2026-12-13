use crate::camoufox::find_camoufox_exe;
use crate::config::{profile_data_dir, SpeedDialTile};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

// ==================== 1. Proxy Checker + Auto Geo-Sync ====================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyCheckResult {
    pub ok: bool,
    pub ip: Option<String>,
    pub country: Option<String>,
    pub country_code: Option<String>,
    pub city: Option<String>,
    pub timezone: Option<String>,
    pub language: Option<String>,
    pub latency_ms: Option<u64>,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct IpApiResp {
    status: Option<String>,
    message: Option<String>,
    country: Option<String>,
    #[serde(rename = "countryCode")]
    country_code: Option<String>,
    city: Option<String>,
    timezone: Option<String>,
    query: Option<String>,
}

pub fn country_code_to_language(code: &str) -> String {
    match code.to_uppercase().as_str() {
        "RU" => "ru-RU",
        "BY" => "ru-BY",
        "KZ" => "ru-KZ",
        "UA" => "uk-UA",
        "US" => "en-US",
        "GB" | "UK" => "en-GB",
        "CA" => "en-CA",
        "AU" => "en-AU",
        "SG" => "en-SG",
        "IN" => "en-IN",
        "DE" => "de-DE",
        "AT" => "de-AT",
        "CH" => "de-CH",
        "FR" => "fr-FR",
        "ES" => "es-ES",
        "MX" => "es-MX",
        "AR" => "es-AR",
        "IT" => "it-IT",
        "NL" => "nl-NL",
        "PL" => "pl-PL",
        "TR" => "tr-TR",
        "BR" => "pt-BR",
        "PT" => "pt-PT",
        "JP" => "ja-JP",
        "KR" => "ko-KR",
        "CN" => "zh-CN",
        "TW" | "HK" => "zh-TW",
        "VN" => "vi-VN",
        "TH" => "th-TH",
        "ID" => "id-ID",
        "SE" => "sv-SE",
        "NO" => "nb-NO",
        "FI" => "fi-FI",
        "CZ" => "cs-CZ",
        "RO" => "ro-RO",
        "IL" => "he-IL",
        "AE" | "SA" => "ar-SA",
        _ => "en-US",
    }
    .to_string()
}

fn normalize_proxy_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    }
}

pub async fn check_proxy_geo(raw_proxy: &str) -> ProxyCheckResult {
    let proxy_url = normalize_proxy_url(raw_proxy);
    let mut builder = reqwest::Client::builder()
        .user_agent("RocketOne/0.6")
        .timeout(Duration::from_secs(9));

    if !proxy_url.is_empty() {
        match reqwest::Proxy::all(&proxy_url) {
            Ok(p) => {
                builder = builder.proxy(p);
            }
            Err(e) => {
                return ProxyCheckResult {
                    ok: false,
                    ip: None,
                    country: None,
                    country_code: None,
                    city: None,
                    timezone: None,
                    language: None,
                    latency_ms: None,
                    error: Some(format!("Некорректный формат прокси: {e}")),
                };
            }
        }
    }

    let client = match builder.build() {
        Ok(c) => c,
        Err(e) => {
            return ProxyCheckResult {
                ok: false,
                ip: None,
                country: None,
                country_code: None,
                city: None,
                timezone: None,
                language: None,
                latency_ms: None,
                error: Some(format!("Ошибка HTTP-клиента: {e}")),
            };
        }
    };

    let started = Instant::now();
    let resp = client
        .get("http://ip-api.com/json/?fields=status,message,country,countryCode,city,timezone,query")
        .send()
        .await;

    match resp {
        Ok(r) if r.status().is_success() => {
            let latency_ms = started.elapsed().as_millis() as u64;
            match r.json::<IpApiResp>().await {
                Ok(data) if data.status.as_deref() == Some("success") => {
                    let lang = data
                        .country_code
                        .as_deref()
                        .map(country_code_to_language);
                    ProxyCheckResult {
                        ok: true,
                        ip: data.query,
                        country: data.country,
                        country_code: data.country_code,
                        city: data.city,
                        timezone: data.timezone,
                        language: lang,
                        latency_ms: Some(latency_ms),
                        error: None,
                    }
                }
                Ok(data) => ProxyCheckResult {
                    ok: false,
                    ip: None,
                    country: None,
                    country_code: None,
                    city: None,
                    timezone: None,
                    language: None,
                    latency_ms: Some(latency_ms),
                    error: Some(
                        data.message
                            .unwrap_or_else(|| "GeoIP-сервис не вернул данные".to_string()),
                    ),
                },
                Err(e) => ProxyCheckResult {
                    ok: false,
                    ip: None,
                    country: None,
                    country_code: None,
                    city: None,
                    timezone: None,
                    language: None,
                    latency_ms: Some(latency_ms),
                    error: Some(format!("Ошибка разбора ответа: {e}")),
                },
            }
        }
        Ok(r) => ProxyCheckResult {
            ok: false,
            ip: None,
            country: None,
            country_code: None,
            city: None,
            timezone: None,
            language: None,
            latency_ms: None,
            error: Some(format!("Прокси вернул HTTP {}", r.status())),
        },
        Err(e) => ProxyCheckResult {
            ok: false,
            ip: None,
            country: None,
            country_code: None,
            city: None,
            timezone: None,
            language: None,
            latency_ms: None,
            error: Some(format!("Не удалось подключиться через прокси: {e}")),
        },
    }
}

// ==================== 2. Chrome / Edge / Brave Bookmarks Import ====================

fn collect_bookmark_urls(node: &serde_json::Value, out: &mut Vec<(String, String)>) {
    if out.len() >= 48 {
        return;
    }
    if node.get("type").and_then(|v| v.as_str()) == Some("url") {
        if let (Some(name), Some(url)) = (
            node.get("name").and_then(|v| v.as_str()),
            node.get("url").and_then(|v| v.as_str()),
        ) {
            if url.starts_with("http://") || url.starts_with("https://") {
                out.push((name.trim().to_string(), url.trim().to_string()));
            }
        }
    }
    if let Some(children) = node.get("children").and_then(|v| v.as_array()) {
        for child in children {
            collect_bookmark_urls(child, out);
        }
    }
}

pub fn read_chrome_bookmarks() -> Result<(String, Vec<SpeedDialTile>), String> {
    let local_app_data = dirs::data_local_dir()
        .ok_or_else(|| "Не удалось определить папку AppData\\Local".to_string())?;

    let candidates = [
        ("Google Chrome", local_app_data.join("Google").join("Chrome").join("User Data").join("Default").join("Bookmarks")),
        ("Google Chrome (Profile 1)", local_app_data.join("Google").join("Chrome").join("User Data").join("Profile 1").join("Bookmarks")),
        ("Microsoft Edge", local_app_data.join("Microsoft").join("Edge").join("User Data").join("Default").join("Bookmarks")),
        ("Brave", local_app_data.join("BraveSoftware").join("Brave-Browser").join("User Data").join("Default").join("Bookmarks")),
    ];

    let mut found: Option<(&str, PathBuf)> = None;
    for (label, path) in candidates {
        if path.is_file() {
            found = Some((label, path));
            break;
        }
    }

    let (source_name, path) = found.ok_or_else(|| {
        "Файл закладок Chrome / Edge / Brave не найден в AppData\\Local.".to_string()
    })?;

    let raw = fs::read_to_string(&path)
        .map_err(|e| format!("Не удалось прочитать закладки {source_name}: {e}"))?;
    let json: serde_json::Value = serde_json::from_str(&raw)
        .map_err(|e| format!("Ошибка разбора файла закладок: {e}"))?;

    let mut collected: Vec<(String, String)> = Vec::new();
    if let Some(roots) = json.get("roots") {
        if let Some(bar) = roots.get("bookmark_bar") {
            collect_bookmark_urls(bar, &mut collected);
        }
        if collected.len() < 12 {
            if let Some(other) = roots.get("other") {
                collect_bookmark_urls(other, &mut collected);
            }
        }
    }

    if collected.is_empty() {
        return Err(format!("В {source_name} не найдено HTTP/HTTPS закладок."));
    }

    let palette = ["#7a8f52", "#3b82f6", "#e11d48", "#8b5cf6", "#f59e0b", "#06b6d4", "#10b981"];
    let tiles: Vec<SpeedDialTile> = collected
        .into_iter()
        .enumerate()
        .map(|(i, (title, url))| {
            let label = if title.is_empty() {
                url.replace("https://", "")
                    .replace("http://", "")
                    .split('/')
                    .next()
                    .unwrap_or("Сайт")
                    .to_string()
            } else {
                title.chars().take(28).collect()
            };
            SpeedDialTile {
                id: format!("imp-{}", chrono::Utc::now().timestamp_millis() + i as i64),
                title: label,
                url,
                color: palette[i % palette.len()].to_string(),
            }
        })
        .collect();

    Ok((source_name.to_string(), tiles))
}

// ==================== 3. Profile Cookies Import / Export ====================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortableCookie {
    pub domain: String,
    pub name: String,
    pub value: String,
    #[serde(default = "default_cookie_path")]
    pub path: String,
    #[serde(default)]
    pub secure: bool,
    #[serde(default)]
    pub http_only: bool,
    #[serde(default)]
    pub expiration_date: Option<f64>,
}

fn default_cookie_path() -> String {
    "/".to_string()
}

/// Parses cookies from either Cookie-Editor / Dolphin JSON array OR Netscape cookies.txt format.
pub fn parse_portable_cookies(raw: &str) -> Result<Vec<PortableCookie>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Вставьте куки в формате JSON или Netscape (.txt)".to_string());
    }

    if trimmed.starts_with('[') {
        let items: Vec<serde_json::Value> = serde_json::from_str(trimmed)
            .map_err(|e| format!("Некорректный JSON кук: {e}"))?;
        let mut out = Vec::new();
        for item in items {
            let domain = item
                .get("domain")
                .or_else(|| item.get("host"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let name = item
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let value = item
                .get("value")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if domain.is_empty() || name.is_empty() {
                continue;
            }
            let path = item
                .get("path")
                .and_then(|v| v.as_str())
                .unwrap_or("/")
                .to_string();
            let secure = item.get("secure").and_then(|v| v.as_bool()).unwrap_or(false);
            let http_only = item
                .get("httpOnly")
                .or_else(|| item.get("http_only"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let expiration_date = item
                .get("expirationDate")
                .or_else(|| item.get("expiry"))
                .or_else(|| item.get("expiration_date"))
                .and_then(|v| v.as_f64());

            out.push(PortableCookie {
                domain,
                name,
                value,
                path,
                secure,
                http_only,
                expiration_date,
            });
        }
        if out.is_empty() {
            return Err("В JSON не найдено валидных кук (нужны поля domain, name, value)".to_string());
        }
        return Ok(out);
    }

    // Netscape Tab-separated cookies.txt format
    let mut out = Vec::new();
    for line in trimmed.lines() {
        let l = line.trim();
        if l.is_empty() || l.starts_with('#') {
            continue;
        }
        let cols: Vec<&str> = l.split('\t').collect();
        if cols.len() >= 7 {
            let domain = cols[0].trim().to_string();
            let path = cols[2].trim().to_string();
            let secure = cols[3].eq_ignore_ascii_case("TRUE");
            let expiry = cols[4].trim().parse::<f64>().ok().filter(|&v| v > 0.0);
            let name = cols[5].trim().to_string();
            let value = cols[6].to_string();
            if !domain.is_empty() && !name.is_empty() {
                out.push(PortableCookie {
                    domain,
                    name,
                    value,
                    path: if path.is_empty() { "/".to_string() } else { path },
                    secure,
                    http_only: false,
                    expiration_date: expiry,
                });
            }
        }
    }
    if out.is_empty() {
        return Err("Не удалось распознать куки. Поддерживаются JSON (Cookie-Editor/Dolphin) и Netscape .txt.".to_string());
    }
    Ok(out)
}

pub fn stage_cookies_for_import(profile_id: &str, raw: &str) -> Result<usize, String> {
    let cookies = parse_portable_cookies(raw)?;
    let count = cookies.len();
    let pdir = profile_data_dir(profile_id);
    fs::create_dir_all(&pdir).map_err(|e| format!("Ошибка папки профиля: {e}"))?;
    let import_path = pdir.join("rocketone_cookies_import.json");
    let json = serde_json::to_string_pretty(&cookies)
        .map_err(|e| format!("Ошибка сериализации кук: {e}"))?;
    fs::write(&import_path, json).map_err(|e| format!("Ошибка записи кук: {e}"))?;
    Ok(count)
}

pub fn read_exported_cookies(profile_id: &str) -> Result<String, String> {
    let pdir = profile_data_dir(profile_id);
    let export_path = pdir.join("rocketone_cookies_export.json");
    if !export_path.is_file() {
        return Err("Файл экспорта кук ещё не создан. Откройте профиль хотя бы на 3 секунды, чтобы RocketOne сохранил куки.".to_string());
    }
    fs::read_to_string(&export_path)
        .map_err(|e| format!("Не удалось прочитать экспортированные куки: {e}"))
}

// ==================== 4. 1-Click Extensions Catalog ====================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogExtension {
    pub slug: String,
    pub addon_id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub installed_global: bool,
}

struct ExtensionMeta {
    slug: &'static str,
    addon_id: &'static str,
    name: &'static str,
    description: &'static str,
    category: &'static str,
}

const CURATED_EXTENSIONS: &[ExtensionMeta] = &[
    ExtensionMeta {
        slug: "ublock-origin",
        addon_id: "uBlock0@raymondhill.net",
        name: "uBlock Origin",
        description: "Лучший блокировщик рекламы, трекеров и вредоносных скриптов с минимальной нагрузкой на ОЗУ.",
        category: "Приватность",
    },
    ExtensionMeta {
        slug: "darkreader",
        addon_id: "addon@darkreader.org",
        name: "Dark Reader",
        description: "Включает аккуратную тёмную тему на любом сайте в интернете.",
        category: "Внешний вид",
    },
    ExtensionMeta {
        slug: "traduzir-paginas-web",
        addon_id: "{036a55b4-5e72-4d05-a06c-cba2dfcc134a}",
        name: "TWP — Перевод страниц",
        description: "Мгновенный перевод целых страниц на русский через Google/Yandex/DeepL, как в Chrome.",
        category: "Удобство",
    },
    ExtensionMeta {
        slug: "cookie-editor",
        addon_id: "{c3c10168-4186-445c-9c5b-63f12b8e2c87}",
        name: "Cookie-Editor",
        description: "Быстрый просмотр, редактирование, экспорт и импорт кук прямо внутри браузера.",
        category: "Антидетект",
    },
    ExtensionMeta {
        slug: "sponsorblock",
        addon_id: "sponsorBlocker@ajay.app",
        name: "SponsorBlock для YouTube",
        description: "Автоматически пропускает рекламные интеграции и интро в видео на YouTube.",
        category: "YouTube",
    },
    ExtensionMeta {
        slug: "bitwarden-password-manager",
        addon_id: "{446900e4-71c2-419f-a6a7-df9c091e268b}",
        name: "Bitwarden",
        description: "Безопасный open-source менеджер паролей с автозаполнением.",
        category: "Безопасность",
    },
];

fn global_extensions_dir() -> Option<PathBuf> {
    let exe = find_camoufox_exe()?;
    let install_dir = exe.parent()?;
    Some(install_dir.join("distribution").join("extensions"))
}

pub fn list_extensions_catalog() -> Vec<CatalogExtension> {
    let ext_dir = global_extensions_dir();
    CURATED_EXTENSIONS
        .iter()
        .map(|m| {
            let installed = ext_dir
                .as_ref()
                .map(|d| d.join(format!("{}.xpi", m.addon_id)).is_file())
                .unwrap_or(false);
            CatalogExtension {
                slug: m.slug.to_string(),
                addon_id: m.addon_id.to_string(),
                name: m.name.to_string(),
                description: m.description.to_string(),
                category: m.category.to_string(),
                installed_global: installed,
            }
        })
        .collect()
}

pub async fn install_catalog_extension(
    slug: &str,
    profile_id: Option<&str>,
) -> Result<String, String> {
    let meta = CURATED_EXTENSIONS
        .iter()
        .find(|m| m.slug == slug)
        .ok_or_else(|| format!("Расширение '{slug}' не найдено в каталоге"))?;

    let target_dir = if let Some(pid) = profile_id {
        profile_data_dir(pid).join("extensions")
    } else {
        global_extensions_dir()
            .ok_or_else(|| "Сначала установите движок Camoufox в разделе «Обновления и логи».".to_string())?
    };

    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Не удалось создать папку расширений: {e}"))?;

    let url = format!(
        "https://addons.mozilla.org/firefox/downloads/latest/{}/latest.xpi",
        meta.slug
    );
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:159.0) Gecko/20100101 Firefox/159.0")
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|e| format!("HTTP error: {e}"))?;

    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Не удалось скачать {}: {e}", meta.name))?;
    if !resp.status().is_success() {
        return Err(format!("Mozilla Add-ons вернул HTTP {}", resp.status()));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Ошибка чтения .xpi {}: {e}", meta.name))?;
    if bytes.len() < 1024 {
        return Err(format!("Скачан повреждённый файл расширения {}", meta.name));
    }

    let xpi_path = target_dir.join(format!("{}.xpi", meta.addon_id));
    fs::write(&xpi_path, &bytes)
        .map_err(|e| format!("Не удалось сохранить .xpi: {e}"))?;

    Ok(format!("Расширение «{}» установлено!", meta.name))
}

pub fn uninstall_catalog_extension(
    slug: &str,
    profile_id: Option<&str>,
) -> Result<String, String> {
    let meta = CURATED_EXTENSIONS
        .iter()
        .find(|m| m.slug == slug)
        .ok_or_else(|| format!("Расширение '{slug}' не найдено в каталоге"))?;

    let target_dir = if let Some(pid) = profile_id {
        profile_data_dir(pid).join("extensions")
    } else {
        global_extensions_dir()
            .ok_or_else(|| "Движок Camoufox не установлен.".to_string())?
    };

    let xpi_path = target_dir.join(format!("{}.xpi", meta.addon_id));
    if xpi_path.is_file() {
        fs::remove_file(&xpi_path)
            .map_err(|e| format!("Не удалось удалить .xpi: {e}"))?;
    }
    Ok(format!("Расширение «{}» удалено", meta.name))
}
