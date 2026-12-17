use crate::config::app_data_dir;
use chrono::Local;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::sync::{oneshot, Mutex, Notify};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationStep {
    pub id: String,
    /// "goto" | "wait" | "waitFor" | "click" | "type" | "scroll" | "key"
    pub kind: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub selector: String,
    /// "css" | "text"
    #[serde(default = "default_match_by")]
    pub match_by: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub clear_first: bool,
    #[serde(default)]
    pub press_enter: bool,
    #[serde(default)]
    pub human_type: bool,
    #[serde(default)]
    pub allow_external: bool,
    #[serde(default = "default_wait_ms")]
    pub ms: u64,
    #[serde(default = "default_min_ms")]
    pub min_ms: u64,
    #[serde(default = "default_max_ms")]
    pub max_ms: u64,
    #[serde(default = "default_timeout_ms")]
    pub timeout_ms: u64,
    /// "down" | "up" | "bottom" | "top" | "toElement"
    #[serde(default = "default_scroll_mode")]
    pub scroll_mode: String,
    #[serde(default = "default_scroll_pixels")]
    pub pixels: i32,
    #[serde(default)]
    pub key: String,
}

fn default_match_by() -> String {
    "css".to_string()
}
fn default_wait_ms() -> u64 {
    1500
}
fn default_min_ms() -> u64 {
    3000
}
fn default_max_ms() -> u64 {
    8000
}
fn default_timeout_ms() -> u64 {
    8000
}
fn default_scroll_mode() -> String {
    "down".to_string()
}
fn default_scroll_pixels() -> i32 {
    500
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationScenario {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    /// "__default__" or profile id
    #[serde(default = "default_profile_id")]
    pub target_profile_id: String,
    /// Optional list of profiles for batch execution (if non-empty, runs across all selected profiles)
    #[serde(default)]
    pub target_profile_ids: Vec<String>,
    /// Optional CSV/TXT lines with header row (e.g. `url,text\nhttps://a.com,hi`) substituted into `{{url}}`, `{{text}}`
    #[serde(default)]
    pub variables_csv: String,
    /// Interval timer schedule (runs automatically every N minutes while RocketOne is open)
    #[serde(default)]
    pub schedule_enabled: bool,
    #[serde(default)]
    pub schedule_minutes: u32,
    #[serde(default = "default_repeat_count")]
    pub repeat_count: u32,
    #[serde(default)]
    pub steps: Vec<AutomationStep>,
    #[serde(default)]
    pub updated_at: String,
}

fn default_profile_id() -> String {
    "__default__".to_string()
}
fn default_repeat_count() -> u32 {
    1
}

/// Parses CSV/TXT data lines into variable maps (`header -> value`, plus `row` / `value`).
/// Supports either header CSV (`url,text\nhttps://a.com,hello`) or plain 1-value-per-line TXT (`{{value}}`).
pub fn parse_variables_csv(raw: &str) -> Vec<HashMap<String, String>> {
    let lines: Vec<&str> = raw
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .collect();
    if lines.is_empty() {
        return Vec::new();
    }
    let delim = if lines[0].contains(';') && !lines[0].contains(',') {
        ';'
    } else if lines[0].contains('\t') {
        '\t'
    } else {
        ','
    };

    let first_cols: Vec<String> = lines[0]
        .split(delim)
        .map(|s| s.trim().trim_matches('"').to_string())
        .collect();

    // If multiple columns and >1 line, treat row 0 as header names
    if first_cols.len() >= 2 && lines.len() >= 2 {
        let mut rows = Vec::new();
        for (idx, line) in lines.iter().skip(1).enumerate() {
            let vals: Vec<&str> = line.split(delim).map(|s| s.trim().trim_matches('"')).collect();
            let mut map = HashMap::new();
            map.insert("row".to_string(), (idx + 1).to_string());
            for (ci, key) in first_cols.iter().enumerate() {
                let v = vals.get(ci).copied().unwrap_or("").to_string();
                if ci == 0 {
                    map.insert("value".to_string(), v.clone());
                }
                if !key.is_empty() {
                    map.insert(key.clone(), v);
                }
            }
            rows.push(map);
        }
        return rows;
    }

    // Otherwise treat each line as a single `{{value}}` / `{{url}}` / `{{text}}` item
    lines
        .iter()
        .enumerate()
        .map(|(idx, line)| {
            let val = line.trim_matches('"').to_string();
            let mut map = HashMap::new();
            map.insert("row".to_string(), (idx + 1).to_string());
            map.insert("value".to_string(), val.clone());
            map.insert("url".to_string(), val.clone());
            map.insert("text".to_string(), val);
            map
        })
        .collect()
}

/// Substitutes `{{key}}` placeholders in an AutomationStep's `url`, `text`, and `selector`.
pub fn substitute_step_vars(step: &AutomationStep, vars: &HashMap<String, String>) -> AutomationStep {
    if vars.is_empty() {
        return step.clone();
    }
    let mut s = step.clone();
    for (k, v) in vars {
        let token = format!("{{{{{k}}}}}");
        if s.url.contains(&token) {
            s.url = s.url.replace(&token, v);
        }
        if s.text.contains(&token) {
            s.text = s.text.replace(&token, v);
        }
        if s.selector.contains(&token) {
            s.selector = s.selector.replace(&token, v);
        }
    }
    s
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationStepLog {
    pub step_index: usize,
    pub repeat: u32,
    pub step_label: String,
    pub status: String, // "running" | "ok" | "error"
    pub detail: String,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationProgress {
    pub scenario_id: String,
    pub running: bool,
    pub current_repeat: u32,
    pub total_repeats: u32,
    pub current_step_index: usize,
    pub total_steps: usize,
    pub step_label: String,
    pub status: String, // "running" | "done" | "cancelled" | "error"
    pub message: String,
    #[serde(default)]
    pub step_logs: Vec<AutomationStepLog>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingBridgeCommand {
    pub cmd_id: String,
    pub step: AutomationStep,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeCommandResult {
    pub cmd_id: String,
    pub ok: bool,
    #[serde(default)]
    pub message: String,
}

/// Shared runtime bridge between Rust automation runner and Camoufox AutoConfig agent.
pub struct AutomationBridge {
    /// Queued command per profile_id (at most one active command per profile at a time)
    pending: Mutex<HashMap<String, PendingBridgeCommand>>,
    /// Oneshot waiters keyed by cmd_id
    waiters: Mutex<HashMap<String, oneshot::Sender<BridgeCommandResult>>>,
    /// Profile currently recording user actions (Stage 2 Macro Recorder)
    recording_profile: Mutex<Option<String>>,
    /// Live Action Synchronizer (Window Synchronizer): master profile -> slave profiles
    sync_master: Mutex<Option<String>>,
    sync_slaves: Mutex<Vec<String>>,
    /// Event-driven wakeup for idle long-polling Camoufox agents (zero idle CPU/IPC overhead)
    pub notify: Arc<Notify>,
    pub cancel_flag: Arc<AtomicBool>,
    pub is_running: Arc<AtomicBool>,
}

impl AutomationBridge {
    pub fn new() -> Self {
        Self {
            pending: Mutex::new(HashMap::new()),
            waiters: Mutex::new(HashMap::new()),
            recording_profile: Mutex::new(None),
            sync_master: Mutex::new(None),
            sync_slaves: Mutex::new(Vec::new()),
            notify: Arc::new(Notify::new()),
            cancel_flag: Arc::new(AtomicBool::new(false)),
            is_running: Arc::new(AtomicBool::new(false)),
        }
    }

    pub async fn set_recording(&self, profile_id: Option<String>) {
        *self.recording_profile.lock().await = profile_id;
        self.notify.notify_waiters();
    }

    pub async fn set_sync(&self, master: Option<String>, slaves: Vec<String>) {
        *self.sync_master.lock().await = master;
        *self.sync_slaves.lock().await = slaves;
        self.notify.notify_waiters();
    }

    pub async fn get_all_sync_slaves(&self) -> Vec<String> {
        if self.sync_master.lock().await.is_none() {
            return Vec::new();
        }
        self.sync_slaves.lock().await.clone()
    }

    pub async fn get_sync_slaves_for(&self, profile_id: &str) -> Vec<String> {
        let is_master = self
            .sync_master
            .lock()
            .await
            .as_deref()
            .map(|m| m == profile_id)
            .unwrap_or(false);
        if !is_master {
            return Vec::new();
        }
        self.sync_slaves.lock().await.clone()
    }

    pub async fn is_recording_for(&self, profile_id: &str) -> bool {
        let rec = self
            .recording_profile
            .lock()
            .await
            .as_deref()
            .map(|p| p == profile_id)
            .unwrap_or(false);
        if rec {
            return true;
        }
        self.sync_master
            .lock()
            .await
            .as_deref()
            .map(|m| m == profile_id)
            .unwrap_or(false)
    }

    pub async fn take_pending(&self, profile_id: &str) -> Option<PendingBridgeCommand> {
        self.pending.lock().await.remove(profile_id)
    }

    pub async fn complete_command(&self, result: BridgeCommandResult) {
        if let Some(tx) = self.waiters.lock().await.remove(&result.cmd_id) {
            let _ = tx.send(result);
        }
    }

    /// Dispatches a step to the target profile's Camoufox agent and waits for completion.
    pub async fn dispatch_step(
        &self,
        profile_id: &str,
        step: AutomationStep,
        timeout_ms: u64,
    ) -> Result<String, String> {
        let cmd_id = format!(
            "cmd_{}_{}",
            Local::now().timestamp_millis(),
            rand::random::<u16>()
        );
        let (tx, rx) = oneshot::channel::<BridgeCommandResult>();
        self.waiters.lock().await.insert(cmd_id.clone(), tx);
        self.pending.lock().await.insert(
            profile_id.to_string(),
            PendingBridgeCommand {
                cmd_id: cmd_id.clone(),
                step,
            },
        );
        self.notify.notify_waiters();

        let wait_limit = std::time::Duration::from_millis(timeout_ms.clamp(3000, 35_000));
        match tokio::time::timeout(wait_limit, rx).await {
            Ok(Ok(res)) => {
                if res.ok {
                    Ok(res.message)
                } else {
                    Err(if res.message.is_empty() {
                        "Шаг не выполнен".to_string()
                    } else {
                        res.message
                    })
                }
            }
            Ok(Err(_)) => Err("Канал выполнения шага был закрыт".to_string()),
            Err(_) => {
                self.pending.lock().await.remove(profile_id);
                self.waiters.lock().await.remove(&cmd_id);
                Err("Таймаут ответа от вкладки браузера (проверьте, что профиль открыт)".to_string())
            }
        }
    }

    pub async fn cancel_all(&self) {
        self.cancel_flag.store(true, Ordering::Relaxed);
        self.pending.lock().await.clear();
        let mut waiters = self.waiters.lock().await;
        for (_, tx) in waiters.drain() {
            let _ = tx.send(BridgeCommandResult {
                cmd_id: String::new(),
                ok: false,
                message: "Остановлено пользователем".to_string(),
            });
        }
        self.notify.notify_waiters();
    }
}

pub fn automations_path() -> PathBuf {
    app_data_dir().join("automations.json")
}

pub fn load_automations() -> Vec<AutomationScenario> {
    if let Ok(content) = fs::read_to_string(automations_path()) {
        if let Ok(mut list) = serde_json::from_str::<Vec<AutomationScenario>>(&content) {
            let mut migrated = false;
            for sc in &mut list {
                if sc.id == "sample_demo" {
                    for st in &mut sc.steps {
                        if matches!(
                            st.label.as_str(),
                            "Открыть GitHub" | "Подождать загрузку" | "Прокрутить вниз"
                        ) {
                            st.label.clear();
                            migrated = true;
                        }
                    }
                }
            }
            if migrated {
                let _ = save_automations(&list);
            }
            return list;
        }
    }
    vec![create_sample_scenario()]
}

pub fn save_automations(list: &[AutomationScenario]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(list)
        .map_err(|e| format!("Не удалось сериализовать сценарии: {e}"))?;
    fs::write(automations_path(), json)
        .map_err(|e| format!("Не удалось сохранить сценарии: {e}"))
}

fn create_sample_scenario() -> AutomationScenario {
    AutomationScenario {
        id: "sample_demo".to_string(),
        name: "Пример: Поиск и прокрутка".to_string(),
        description: "Демо-сценарий: открывает сайт, ждёт загрузку и плавно прокручивает страницу".to_string(),
        target_profile_id: "__default__".to_string(),
        target_profile_ids: Vec::new(),
        variables_csv: String::new(),
        schedule_enabled: false,
        schedule_minutes: 60,
        repeat_count: 1,
        updated_at: Local::now().format("%d.%m.%Y").to_string(),
        steps: vec![
            AutomationStep {
                id: "st_1".into(),
                kind: "goto".into(),
                label: String::new(),
                url: "https://github.com".into(),
                selector: String::new(),
                match_by: "css".into(),
                text: String::new(),
                clear_first: false,
                press_enter: false,
                human_type: false,
                allow_external: false,
                ms: 1500,
                min_ms: 3000,
                max_ms: 8000,
                timeout_ms: 8000,
                scroll_mode: "down".into(),
                pixels: 500,
                key: String::new(),
            },
            AutomationStep {
                id: "st_2".into(),
                kind: "wait".into(),
                label: String::new(),
                url: String::new(),
                selector: String::new(),
                match_by: "css".into(),
                text: String::new(),
                clear_first: false,
                press_enter: false,
                human_type: false,
                allow_external: false,
                ms: 2000,
                min_ms: 3000,
                max_ms: 8000,
                timeout_ms: 8000,
                scroll_mode: "down".into(),
                pixels: 500,
                key: String::new(),
            },
            AutomationStep {
                id: "st_3".into(),
                kind: "scroll".into(),
                label: String::new(),
                url: String::new(),
                selector: String::new(),
                match_by: "css".into(),
                text: String::new(),
                clear_first: false,
                press_enter: false,
                human_type: false,
                allow_external: false,
                ms: 1500,
                min_ms: 3000,
                max_ms: 8000,
                timeout_ms: 8000,
                scroll_mode: "down".into(),
                pixels: 700,
                key: String::new(),
            },
        ],
    }
}
