use crate::config::{save_config, SpeedDialTile};
use crate::AppState;
use rand::Rng;
use serde::Deserialize;
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

pub const SPEEDDIAL_PORT: u16 = 47891;

static CSRF_TOKEN: OnceLock<String> = OnceLock::new();

fn csrf_token() -> &'static str {
    CSRF_TOKEN.get_or_init(|| {
        let mut rng = rand::thread_rng();
        let a: u64 = rng.gen();
        let b: u64 = rng.gen();
        format!("{a:016x}{b:016x}")
    })
}

pub fn api_token() -> &'static str {
    csrf_token()
}

pub fn speeddial_url() -> String {
    format!("http://127.0.0.1:{SPEEDDIAL_PORT}/")
}

/// Hardened Speed Dial HTML/JS:
/// - Protected against CSRF via per-session X-RocketOne-Token header
/// - Protected against XSS by using textContent (never innerHTML for user titles)
/// - Validates tile URLs strictly to http:// or https://
pub fn speeddial_page_html() -> String {
    let token = csrf_token();
    format!(
        r##"<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<title>RocketOne — Новая вкладка</title>
<link id="fav" rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%237a8f52' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z'/%3E%3Cpath d='m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z'/%3E%3Cpath d='M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0'/%3E%3Cpath d='M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5'/%3E%3C/svg%3E" />
<style>
  :root {{ --accent: #7a8f52; }}
  * {{ box-sizing: border-box; margin: 0; padding: 0; font-family: "Segoe UI", system-ui, sans-serif; }}
  body {{
    min-height: 100vh; color: #f1f3f1; background: #0b0c0e;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    padding: 36px 24px; transition: background 0.3s ease;
  }}
  .brand {{ font-size: 30px; font-weight: 800; letter-spacing: 0.05em; margin-bottom: 22px; user-select: none; }}
  .brand span {{ color: var(--accent); }}
  .search-form {{ width: 100%; max-width: 560px; margin-bottom: 34px; }}
  .search-input {{
    width: 100%; padding: 14px 20px; border-radius: 12px;
    background: rgba(18, 20, 23, 0.88);
    border: 1px solid color-mix(in srgb, var(--accent) 42%, #2c3036);
    color: #fff; font-size: 15px; outline: none; transition: border-color .2s, box-shadow .2s;
  }}
  .search-input:focus {{
    border-color: var(--accent);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 22%, transparent);
  }}
  .grid {{
    display: grid; grid-template-columns: repeat(auto-fill, minmax(136px, 152px));
    justify-content: center; gap: 15px; width: 100%; max-width: 680px;
  }}
  .tile-wrap {{ position: relative; }}
  .tile {{
    height: 92px; border-radius: 8px;
    clip-path: polygon(14px 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%, 0 14px);
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 5px;
    text-decoration: none; color: #fff; font-weight: 600; font-size: 13px; padding: 8px;
    border: 1px solid rgba(255,255,255,0.12); transition: transform .15s ease, filter .15s ease;
    text-align: center;
  }}
  .tile:hover {{ transform: translateY(-3px); filter: brightness(1.12); }}
  .sub {{ font-size: 11px; opacity: 0.78; font-weight: 400; max-width: 124px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }}
  .del-btn {{
    position: absolute; top: 6px; right: 6px; width: 22px; height: 22px; border-radius: 6px;
    border: none; background: rgba(0,0,0,0.62); color: #e4e4e7; font-size: 13px; line-height: 1;
    cursor: pointer; opacity: 0; transition: opacity .15s, background .15s;
    display: flex; align-items: center; justify-content: center; z-index: 5;
  }}
  .tile-wrap:hover .del-btn {{ opacity: 1; }}
  .del-btn:hover {{ background: #dc2626; color: #fff; }}
  .add-tile {{
    height: 92px; width: 100%; cursor: pointer;
    clip-path: polygon(14px 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%, 0 14px);
    background: rgba(20, 23, 28, 0.72); border: 1px dashed color-mix(in srgb, var(--accent) 55%, #3f444d);
    color: #d4d4d8; font-size: 13px; font-weight: 600;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
    transition: background .15s, border-color .15s, transform .15s;
  }}
  .add-tile:hover {{ background: color-mix(in srgb, var(--accent) 18%, #14171c); border-color: var(--accent); transform: translateY(-3px); color: #fff; }}
  .modal-bg {{
    position: fixed; inset: 0; background: rgba(0,0,0,0.7); backdrop-filter: blur(4px);
    display: none; align-items: center; justify-content: center; z-index: 50;
  }}
  .modal-bg.open {{ display: flex; }}
  .modal {{
    width: 360px; background: #13161a; border: 1px solid color-mix(in srgb, var(--accent) 50%, #2b3038);
    border-radius: 16px; padding: 20px; display: flex; flex-direction: column; gap: 12px;
  }}
  .modal h3 {{ font-size: 15px; color: #fff; }}
  .modal label {{ font-size: 11px; color: #a1a1aa; display: block; margin-bottom: 4px; }}
  .modal input {{
    width: 100%; padding: 9px 12px; border-radius: 8px; background: #0c0e11;
    border: 1px solid #27272a; color: #fff; font-size: 13px; outline: none;
  }}
  .modal input:focus {{ border-color: var(--accent); }}
  .swatches {{ display: flex; gap: 8px; flex-wrap: wrap; }}
  .swatch {{
    width: 24px; height: 24px; border-radius: 6px; border: 2px solid transparent; cursor: pointer;
  }}
  .swatch.active {{ border-color: #fff; transform: scale(1.1); }}
  .actions {{ display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }}
  .btn {{ padding: 8px 14px; border-radius: 8px; border: none; font-size: 12px; font-weight: 600; cursor: pointer; }}
  .btn-cancel {{ background: #27272a; color: #e4e4e7; }}
  .btn-save {{ background: var(--accent); color: #0b0c0e; }}
</style>
</head>
<body>
  <div class="brand">ROCKET<span>ONE</span></div>
  <form class="search-form" id="searchForm">
    <input class="search-input" id="searchInput" placeholder="Найти в интернете или введите адрес..." autocomplete="off" />
  </form>
  <div class="grid" id="grid"></div>

  <div class="modal-bg" id="modalBg">
    <form class="modal" id="addForm">
      <h3>Добавить сайт на панель</h3>
      <div>
        <label>Название</label>
        <input id="tileTitle" placeholder="Например: Telegram Web" required maxlength="40" />
      </div>
      <div>
        <label>Адрес (URL)</label>
        <input id="tileUrl" placeholder="https://web.telegram.org" required maxlength="300" />
      </div>
      <div>
        <label>Цвет плитки</label>
        <div class="swatches" id="swatches"></div>
      </div>
      <div class="actions">
        <button type="button" class="btn btn-cancel" id="cancelBtn">Отмена</button>
        <button type="submit" class="btn btn-save">Добавить</button>
      </div>
    </form>
  </div>

<script>
const API = "http://127.0.0.1:{SPEEDDIAL_PORT}";
const TOKEN = "{token}";
const COLORS = ["#c91e1e","#5865f2","#7c3aed","#ea580c","#7a8f52","#0f766e","#2563eb","#db2777","#27272a"];
let selectedColor = "#7a8f52";

function hostOf(u) {{
  try {{ return new URL(u).hostname.replace(/^www\./, ""); }} catch {{ return u; }}
}}

function safeUrl(u) {{
  try {{
    const parsed = new URL(u);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.href;
  }} catch {{}}
  return "https://www.google.com";
}}

function applyTheme(state) {{
  const accent = state.accentColor || "#7a8f52";
  document.documentElement.style.setProperty("--accent", accent);
  const hex = accent.replace("#", "");
  const fav = document.getElementById("fav");
  if (fav) {{
    fav.href = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23${{hex}}' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z'/%3E%3Cpath d='m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z'/%3E%3Cpath d='M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0'/%3E%3Cpath d='M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5'/%3E%3C/svg%3E`;
  }}
  const p = state.backgroundPreset || "nebula";
  if (p === "custom" && state.customBgDataUrl) {{
    document.body.style.background = `linear-gradient(rgba(11,12,14,0.68), rgba(11,12,14,0.84)), url('${{state.customBgDataUrl}}') center/cover no-repeat fixed`;
  }} else if (p === "grid") {{
    document.body.style.background = `#0b0c0e`;
    document.body.style.backgroundImage = `linear-gradient(${{accent}}1c 1px, transparent 1px), linear-gradient(90deg, ${{accent}}1c 1px, transparent 1px)`;
    document.body.style.backgroundSize = "38px 38px";
  }} else if (p === "obsidian") {{
    document.body.style.background = `radial-gradient(circle at 50% 0%, #1d2024 0%, #090a0b 70%)`;
  }} else if (p === "waves") {{
    document.body.style.background = `radial-gradient(ellipse at 50% 110%, ${{accent}}44 0%, #0d0e11 55%, #090a0c 100%)`;
  }} else {{
    document.body.style.background = `radial-gradient(circle at 20% 25%, ${{accent}}33 0%, transparent 45%), radial-gradient(circle at 80% 75%, ${{accent}}22 0%, #0b0c0e 60%)`;
  }}
}}

function renderTiles(tiles) {{
  const grid = document.getElementById("grid");
  grid.innerHTML = "";
  for (const t of tiles) {{
    const wrap = document.createElement("div");
    wrap.className = "tile-wrap";
    const a = document.createElement("a");
    a.className = "tile";
    a.href = safeUrl(t.url);
    a.style.background = `linear-gradient(135deg, ${{t.color}}, #14171c)`;
    const titleSpan = document.createElement("span");
    titleSpan.textContent = t.title;
    const subSpan = document.createElement("span");
    subSpan.className = "sub";
    subSpan.textContent = hostOf(t.url);
    a.appendChild(titleSpan);
    a.appendChild(subSpan);
    const del = document.createElement("button");
    del.className = "del-btn";
    del.type = "button";
    del.title = "Удалить плитку";
    del.textContent = "×";
    del.onclick = async (e) => {{
      e.preventDefault(); e.stopPropagation();
      await fetch(`${{API}}/api/tiles/${{encodeURIComponent(t.id)}}`, {{
        method: "DELETE",
        headers: {{ "X-RocketOne-Token": TOKEN }}
      }});
      loadState();
    }};
    wrap.appendChild(a);
    wrap.appendChild(del);
    grid.appendChild(wrap);
  }}
  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "add-tile";
  addBtn.innerHTML = `<span style="font-size:22px;line-height:1">+</span><span>Добавить</span>`;
  addBtn.onclick = () => {{
    document.getElementById("modalBg").classList.add("open");
    document.getElementById("tileTitle").focus();
  }};
  grid.appendChild(addBtn);
}}

async function loadState() {{
  try {{
    const res = await fetch(`${{API}}/api/state`, {{
      cache: "no-store",
      headers: {{ "X-RocketOne-Token": TOKEN }}
    }});
    if (!res.ok) return;
    const state = await res.json();
    applyTheme(state);
    renderTiles(state.tiles || []);
  }} catch (err) {{
    console.error(err);
  }}
}}

function renderSwatches() {{
  const box = document.getElementById("swatches");
  box.innerHTML = "";
  for (const c of COLORS) {{
    const b = document.createElement("button");
    b.type = "button";
    b.className = "swatch" + (c === selectedColor ? " active" : "");
    b.style.background = c;
    b.onclick = () => {{ selectedColor = c; renderSwatches(); }};
    box.appendChild(b);
  }}
}}

document.getElementById("searchForm").onsubmit = (e) => {{
  e.preventDefault();
  const q = document.getElementById("searchInput").value.trim();
  if (!q) return;
  if (/^https?:\/\//i.test(q) || (/^[a-z0-9-]+\.[a-z]{{2,}}/i.test(q) && !q.includes(" "))) {{
    location.href = /^https?:\/\//i.test(q) ? q : `https://${{q}}`;
  }} else {{
    location.href = `https://www.google.com/search?q=${{encodeURIComponent(q)}}`;
  }}
}};

document.getElementById("cancelBtn").onclick = () => {{
  document.getElementById("modalBg").classList.remove("open");
}};

document.getElementById("addForm").onsubmit = async (e) => {{
  e.preventDefault();
  const title = document.getElementById("tileTitle").value.trim();
  const url = document.getElementById("tileUrl").value.trim();
  if (!title || !url) return;
  await fetch(`${{API}}/api/tiles`, {{
    method: "POST",
    headers: {{
      "Content-Type": "application/json",
      "X-RocketOne-Token": TOKEN
    }},
    body: JSON.stringify({{ title, url, color: selectedColor }})
  }});
  document.getElementById("tileTitle").value = "";
  document.getElementById("tileUrl").value = "";
  document.getElementById("modalBg").classList.remove("open");
  loadState();
}};

document.addEventListener("visibilitychange", () => {{
  if (!document.hidden) loadState();
}});

renderSwatches();
loadState();
</script>
</body>
</html>
"##
    )
}

#[derive(Deserialize)]
struct AddTileBody {
    title: String,
    url: String,
    color: Option<String>,
}

pub fn spawn_speeddial_server(app: AppHandle) {
    // Initialize session CSRF token immediately
    let _ = csrf_token();
    tauri::async_runtime::spawn(async move {
        let Ok(listener) = TcpListener::bind(("127.0.0.1", SPEEDDIAL_PORT)).await else {
            return;
        };
        loop {
            if let Ok((stream, _)) = listener.accept().await {
                let app_clone = app.clone();
                tokio::spawn(async move {
                    let _ = handle_http(stream, app_clone).await;
                });
            }
        }
    });
}

fn has_valid_token(req: &str) -> bool {
    let expected = csrf_token();
    for line in req.lines().skip(1) {
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("x-rocketone-token") && v.trim() == expected {
                return true;
            }
        }
    }
    false
}

fn sanitize_tile_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_lowercase();
    if lower.starts_with("javascript:")
        || lower.starts_with("data:")
        || lower.starts_with("file:")
        || lower.starts_with("vbscript:")
    {
        return None;
    }
    if lower.starts_with("http://") || lower.starts_with("https://") {
        Some(trimmed.to_string())
    } else {
        Some(format!("https://{trimmed}"))
    }
}

async fn handle_http(mut stream: TcpStream, app: AppHandle) -> Result<(), String> {
    let mut buf = [0u8; 8192];
    let n = stream.read(&mut buf).await.map_err(|e| e.to_string())?;
    if n == 0 {
        return Ok(());
    }
    let req = String::from_utf8_lossy(&buf[..n]);
    let mut lines = req.lines();
    let first = lines.next().unwrap_or("");
    let parts: Vec<&str> = first.split_whitespace().collect();
    if parts.len() < 2 {
        return Ok(());
    }
    let method = parts[0];
    let path = parts[1].split('?').next().unwrap_or(parts[1]);

    if method == "OPTIONS" {
        write_response(&mut stream, "204 No Content", "text/plain", "").await;
        return Ok(());
    }

    let Some(state) = app.try_state::<AppState>() else {
        write_response(&mut stream, "500 Internal Server Error", "text/plain", "no state").await;
        return Ok(());
    };

    if method == "GET" && (path == "/" || path == "/speeddial") {
        let html = speeddial_page_html();
        write_response(&mut stream, "200 OK", "text/html; charset=utf-8", &html).await;
    } else if path.starts_with("/api/") {
        if !has_valid_token(&req) {
            write_response(&mut stream, "403 Forbidden", "text/plain", "forbidden").await;
            return Ok(());
        }
        if method == "GET" && path == "/api/automation/poll" {
            let query = parts[1].split('?').nth(1).unwrap_or("");
            let profile_id = query
                .split('&')
                .find_map(|kv| kv.strip_prefix("profile="))
                .unwrap_or("");
            let client_was_recording = query
                .split('&')
                .find_map(|kv| kv.strip_prefix("rec="))
                .map(|v| v == "1")
                .unwrap_or(false);

            // Event-driven long-poll: if idle (no command & recording state unchanged), wait up to 20s
            // on Notify so idle profiles send ~1 request/20s instead of hammering Firefox every 450ms!
            let mut cmd = state.automation_bridge.take_pending(profile_id).await;
            let mut recording = state.automation_bridge.is_recording_for(profile_id).await;
            if cmd.is_none() && recording == client_was_recording {
                let wait_dur = if recording {
                    std::time::Duration::from_millis(800)
                } else {
                    std::time::Duration::from_secs(20)
                };
                let _ = tokio::time::timeout(
                    wait_dur,
                    state.automation_bridge.notify.notified(),
                )
                .await;
                cmd = state.automation_bridge.take_pending(profile_id).await;
                recording = state.automation_bridge.is_recording_for(profile_id).await;
            }

            let body = if let Some(cmd) = cmd {
                serde_json::json!({
                    "cmdId": cmd.cmd_id,
                    "step": cmd.step,
                    "recording": recording,
                })
                .to_string()
            } else {
                serde_json::json!({
                    "cmdId": serde_json::Value::Null,
                    "recording": recording,
                })
                .to_string()
            };
            write_response(&mut stream, "200 OK", "application/json; charset=utf-8", &body).await;
        } else if method == "POST" && path == "/api/automation/result" {
            let body_str = req.split("\r\n\r\n").nth(1).unwrap_or("");
            if let Ok(res) =
                serde_json::from_str::<crate::automation::BridgeCommandResult>(body_str)
            {
                state.automation_bridge.complete_command(res).await;
                write_response(&mut stream, "200 OK", "application/json", r#"{"ok":true}"#).await;
            } else {
                write_response(&mut stream, "400 Bad Request", "text/plain", "bad result").await;
            }
        } else if method == "POST" && path == "/api/automation/recorded-step" {
            let body_str = req.split("\r\n\r\n").nth(1).unwrap_or("");
            if let Ok(step) = serde_json::from_str::<crate::automation::AutomationStep>(body_str) {
                let _ = app.emit("automation-recorded-step", &step);
                // Live Action Synchronizer: mirror master actions to all selected slave profiles with natural jitter
                let slaves = state.automation_bridge.get_all_sync_slaves().await;
                if !slaves.is_empty() {
                    let bridge = state.automation_bridge.clone();
                    for (idx, slave_id) in slaves.into_iter().enumerate() {
                        let b = bridge.clone();
                        let st = step.clone();
                        let jitter_ms: u64 = 120 + ((idx as u64) * 75) + (rand::thread_rng().gen_range(0..180));
                        tauri::async_runtime::spawn(async move {
                            tokio::time::sleep(std::time::Duration::from_millis(jitter_ms)).await;
                            let _ = b.dispatch_step(&slave_id, st, 8000).await;
                        });
                    }
                }
                write_response(&mut stream, "200 OK", "application/json", r#"{"ok":true}"#).await;
            } else {
                write_response(&mut stream, "400 Bad Request", "text/plain", "bad step").await;
            }
        } else if method == "POST" && path == "/api/automation/hotkey" {
            let _ = app.emit("automation-hotkey", "f8");
            write_response(&mut stream, "200 OK", "application/json", r#"{"ok":true}"#).await;
        } else if method == "GET" && path == "/api/state" {
            let cfg = state.config.lock().await.clone();
            let body = serde_json::json!({
                "accentColor": cfg.accent_color,
                "backgroundPreset": cfg.background_preset,
                "customBgDataUrl": cfg.custom_bg_data_url,
                "tiles": cfg.speed_dial_tiles,
            })
            .to_string();
            write_response(&mut stream, "200 OK", "application/json; charset=utf-8", &body).await;
        } else if method == "POST" && path == "/api/tiles" {
            let body_str = req.split("\r\n\r\n").nth(1).unwrap_or("");
            if let Ok(input) = serde_json::from_str::<AddTileBody>(body_str) {
                let Some(url) = sanitize_tile_url(&input.url) else {
                    write_response(&mut stream, "400 Bad Request", "text/plain", "invalid url").await;
                    return Ok(());
                };
                let tile = SpeedDialTile {
                    id: format!("t-{:x}", rand::thread_rng().gen::<u32>()),
                    title: input.title.trim().chars().take(40).collect(),
                    url,
                    color: input.color.unwrap_or_else(|| "#7a8f52".to_string()),
                };
                let mut cfg = state.config.lock().await;
                cfg.speed_dial_tiles.push(tile);
                let _ = save_config(&cfg);
                let json =
                    serde_json::to_string(&cfg.speed_dial_tiles).unwrap_or_else(|_| "[]".into());
                write_response(&mut stream, "200 OK", "application/json; charset=utf-8", &json)
                    .await;
            } else {
                write_response(&mut stream, "400 Bad Request", "text/plain", "invalid json").await;
            }
        } else if method == "DELETE" && path.starts_with("/api/tiles/") {
            let tile_id = path.trim_start_matches("/api/tiles/");
            let mut cfg = state.config.lock().await;
            cfg.speed_dial_tiles.retain(|t| t.id != tile_id);
            let _ = save_config(&cfg);
            let json = serde_json::to_string(&cfg.speed_dial_tiles).unwrap_or_else(|_| "[]".into());
            write_response(&mut stream, "200 OK", "application/json; charset=utf-8", &json).await;
        } else {
            write_response(&mut stream, "404 Not Found", "text/plain", "not found").await;
        }
    } else {
        write_response(&mut stream, "404 Not Found", "text/plain", "not found").await;
    }

    Ok(())
}

async fn write_response(stream: &mut TcpStream, status: &str, content_type: &str, body: &str) {
    let origin = format!("http://127.0.0.1:{SPEEDDIAL_PORT}");
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: {origin}\r\nAccess-Control-Allow-Methods: GET, POST, DELETE, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type, X-RocketOne-Token\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(resp.as_bytes()).await;
}
