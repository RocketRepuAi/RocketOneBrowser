import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AppConfig,
  AppReleaseInfo,
  AutomationProgress,
  AutomationScenario,
  AutomationStep,
  BrowserProfile,
  CamoufoxDownloadProgress,
  CamoufoxReleaseInfo,
  CatalogExtension,
  DeletedProfileEntry,
  EnvironmentStatus,
  GxTelemetry,
  LogEntry,
  ProbeProgressPayload,
  ProbeResult,
  ProxyCheckResult,
  SavedProxy,
  ZapretReleaseInfo,
  ZapretStatusSnapshot,
} from "./types";

export const isTauri = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const getConfig = () => invoke<AppConfig>("get_config");
export const updateConfig = (newConfig: AppConfig) =>
  invoke<AppConfig>("update_config", { newConfig });
export const getEnvironmentStatus = () =>
  invoke<EnvironmentStatus>("get_environment_status");
export const getLogs = () => invoke<LogEntry[]>("get_logs");
export const clearLogs = () => invoke<void>("clear_logs");

// Profiles & Camoufox
export const getProfiles = () => invoke<BrowserProfile[]>("get_profiles");
export const getDeletedProfiles = () =>
  invoke<DeletedProfileEntry[]>("get_deleted_profiles");
export const getRunningProfiles = () => invoke<string[]>("get_running_profiles");
export const createProfile = (input: {
  name: string;
  tag: string;
  tagColor: string;
  status?: string;
  networkMode: string;
  customProxy: string;
  osPreset: string;
  timezone: string;
  language: string;
  geoLatitude?: number | null;
  geoLongitude?: number | null;
  webrtcIp?: string | null;
  notes: string;
}) => invoke<BrowserProfile>("create_profile", { input });
export const updateProfile = (profile: BrowserProfile) =>
  invoke<BrowserProfile>("update_profile", { profile });
export const regenerateProfileFingerprint = (profileId: string, osPreset: string) =>
  invoke<BrowserProfile>("regenerate_profile_fingerprint", { profileId, osPreset });
export const deleteProfile = (profileId: string) =>
  invoke<void>("delete_profile", { profileId });
export const restoreProfile = (profileId: string) =>
  invoke<BrowserProfile>("restore_profile", { profileId });
export const purgeDeletedProfile = (profileId: string) =>
  invoke<void>("purge_deleted_profile", { profileId });
export const launchProfile = (profileId: string) =>
  invoke<void>("launch_profile", { profileId });
export const stopProfile = (profileId: string) =>
  invoke<void>("stop_profile", { profileId });
export const focusEmbeddedProfile = (profileId: string) =>
  invoke<void>("focus_embedded_profile", { profileId });
export const hideAllEmbedded = () => invoke<void>("hide_all_embedded");
export const checkCamoufoxUpdate = () =>
  invoke<CamoufoxReleaseInfo>("check_camoufox_update");
export const installOrUpdateCamoufox = () =>
  invoke<CamoufoxReleaseInfo>("install_or_update_camoufox");

// ZapretOne
export const getZapretStatus = () =>
  invoke<ZapretStatusSnapshot>("get_zapret_status");
export const connectZapret = (strategy?: string | null) =>
  invoke<ZapretStatusSnapshot>("connect_zapret", { strategy: strategy ?? null });
export const disconnectZapret = () =>
  invoke<ZapretStatusSnapshot>("disconnect_zapret");
export const cancelProbe = () => invoke<void>("cancel_probe");
export const autoProbeStrategies = (stopOnFirst: boolean) =>
  invoke<ProbeResult[]>("auto_probe_strategies", { stopOnFirst });
export const checkZapretUpdate = () =>
  invoke<ZapretReleaseInfo>("check_zapret_update");
export const installOrUpdateZapret = () =>
  invoke<ZapretReleaseInfo>("install_or_update_zapret");
export const rollbackZapretVersion = () => invoke<void>("rollback_zapret_version");
export const installCloudflare = () => invoke<string>("install_cloudflare");

// Self-Updater
export const getAppVersion = () => invoke<string>("get_app_version");
export const checkAppUpdate = () => invoke<AppReleaseInfo>("check_app_update");
export const installAppUpdate = () => invoke<void>("install_app_update");

// Events
export const onGxTelemetry = (cb: (t: GxTelemetry) => void): Promise<UnlistenFn> =>
  listen<GxTelemetry>("gx-telemetry", (e) => cb(e.payload));
export const onRunningProfilesChanged = (
  cb: (ids: string[]) => void
): Promise<UnlistenFn> =>
  listen<string[]>("running-profiles-changed", (e) => cb(e.payload));
export const onZapretStatusChanged = (
  cb: (s: ZapretStatusSnapshot) => void
): Promise<UnlistenFn> =>
  listen<ZapretStatusSnapshot>("zapret-status-changed", (e) => cb(e.payload));
export const onLogEntry = (cb: (entry: LogEntry) => void): Promise<UnlistenFn> =>
  listen<LogEntry>("log-entry", (e) => cb(e.payload));
export const onProbeProgress = (
  cb: (p: ProbeProgressPayload) => void
): Promise<UnlistenFn> =>
  listen<ProbeProgressPayload>("probe-progress", (e) => cb(e.payload));
export const onCamoufoxProgress = (
  cb: (p: CamoufoxDownloadProgress) => void
): Promise<UnlistenFn> =>
  listen<CamoufoxDownloadProgress>("camoufox-download-progress", (e) => cb(e.payload));
export const onZapretDownloadProgress = (
  cb: (pct: number) => void
): Promise<UnlistenFn> =>
  listen<number>("zapret-download-progress", (e) => cb(e.payload));
export const onAppDownloadProgress = (
  cb: (pct: number) => void
): Promise<UnlistenFn> =>
  listen<number>("app-download-progress", (e) => cb(e.payload));
export const DEFAULT_BROWSER_ID = "__default__";

export interface ProfileMenuSnapshot {
  accentColor: string;
  profiles: BrowserProfile[];
  runningIds: string[];
  activeId: string | null;
}

export const getActiveBrowser = () =>
  invoke<string | null>("get_active_browser");
export const setTelemetryActive = (active: boolean) =>
  invoke<void>("set_telemetry_active", { active });
export const toggleProfileMenu = (
  anchorRightCss: number,
  anchorBottomCss: number
) =>
  invoke<void>("toggle_profile_menu", {
    anchorRightCss,
    anchorBottomCss,
  });
export const profileMenuAction = (action: string, profileId: string | null) =>
  invoke<void>("profile_menu_action", { action, profileId });

export const onActiveBrowserChanged = (
  cb: (profileId: string | null) => void
): Promise<UnlistenFn> =>
  listen<string | null>("active-browser-changed", (e) => cb(e.payload));
export const onProfileMenuAction = (
  cb: (payload: { action: string; profileId: string | null }) => void
): Promise<UnlistenFn> =>
  listen<{ action: string; profileId: string | null }>(
    "profile-menu-action",
    (e) => cb(e.payload)
  );
export const onProfileMenuRefresh = (
  cb: (snap: ProfileMenuSnapshot) => void
): Promise<UnlistenFn> =>
  listen<ProfileMenuSnapshot>("profile-menu-refresh", (e) => cb(e.payload));

export interface TabContextMenuPayload {
  kind: "group" | "tab";
  targetId: string;
  groupName?: string;
  groupColor?: string;
  groupCollapsed?: boolean;
  inGroupId?: string | null;
  groups: Array<{ id: string; name: string; color: string }>;
}

export interface TabContextActionPayload {
  action:
    | "close-menu"
    | "group-color"
    | "group-rename"
    | "group-toggle"
    | "group-ungroup"
    | "group-close-all"
    | "tab-new-group"
    | "tab-add-to-group"
    | "tab-remove-from-group"
    | "tab-close";
  targetId?: string;
  groupId?: string;
  color?: string;
}

export const openTabContextMenu = (
  anchorXCss: number,
  anchorYCss: number,
  heightCss: number,
  payload: TabContextMenuPayload
) =>
  invoke<void>("open_tab_context_menu", {
    anchorXCss,
    anchorYCss,
    heightCss,
    payload,
  });

export const tabContextMenuAction = (payload: TabContextActionPayload) =>
  invoke<void>("tab_context_menu_action", { payload });

export const onTabContextRefresh = (
  cb: (payload: TabContextMenuPayload) => void
): Promise<UnlistenFn> =>
  listen<TabContextMenuPayload>("tab-context-refresh", (e) => cb(e.payload));

export const onTabContextAction = (
  cb: (payload: TabContextActionPayload) => void
): Promise<UnlistenFn> =>
  listen<TabContextActionPayload>("tab-context-action", (e) => cb(e.payload));

// Automation Studio
export const getAutomations = () =>
  invoke<AutomationScenario[]>("get_automations");
export const saveAutomation = (scenario: AutomationScenario) =>
  invoke<AutomationScenario[]>("save_automation", { scenario });
export const deleteAutomation = (scenarioId: string) =>
  invoke<AutomationScenario[]>("delete_automation", { scenarioId });
export const runAutomation = (scenarioId: string) =>
  invoke<void>("run_automation", { scenarioId });
export const cancelAutomation = () => invoke<void>("cancel_automation");
export const onAutomationProgress = (
  cb: (progress: AutomationProgress) => void
): Promise<UnlistenFn> =>
  listen<AutomationProgress>("automation-progress", (e) => cb(e.payload));

export const startAutomationRecording = (profileId: string) =>
  invoke<void>("start_automation_recording", { profileId });
export const stopAutomationRecording = () =>
  invoke<void>("stop_automation_recording");
export const onAutomationRecordedStep = (
  cb: (step: AutomationStep) => void
): Promise<UnlistenFn> =>
  listen<AutomationStep>("automation-recorded-step", (e) => cb(e.payload));
export const onAutomationHotkey = (
  cb: (key: string) => void
): Promise<UnlistenFn> =>
  listen<string>("automation-hotkey", (e) => cb(e.payload));

// Native Rust window controls (always reliable in windowed & maximized modes)
export const windowMinimize = () => invoke<void>("window_minimize");
export const windowToggleMaximize = () =>
  invoke<void>("window_toggle_maximize");
export const windowClose = () => invoke<void>("window_close");
export const windowStartDragging = () => invoke<void>("window_start_dragging");
export const getStartupFlags = () =>
  invoke<[boolean, boolean]>("get_startup_flags");

// Power Tools: Proxy Geo-Check, Chrome Bookmarks, Cookies, 1-Click Extensions
export const checkProxyGeo = (proxyUrl: string) =>
  invoke<ProxyCheckResult>("check_proxy_geo", { proxyUrl });
export const importChromeBookmarks = () =>
  invoke<string>("import_chrome_bookmarks");
export const importProfileCookies = (profileId: string, rawCookies: string) =>
  invoke<number>("import_profile_cookies", { profileId, rawCookies });
export const exportProfileCookies = (profileId: string) =>
  invoke<string>("export_profile_cookies", { profileId });
export const listExtensionsCatalog = () =>
  invoke<CatalogExtension[]>("list_extensions_catalog");
export const installCatalogExtension = (slug: string, profileId?: string | null) =>
  invoke<string>("install_catalog_extension", { slug, profileId: profileId ?? null });
export const uninstallCatalogExtension = (slug: string, profileId?: string | null) =>
  invoke<string>("uninstall_catalog_extension", { slug, profileId: profileId ?? null });

// v0.7.0: Proxy Manager, Bulk Create, Profile Zip Backup/Restore, Action Synchronizer
export const getProxies = () => invoke<SavedProxy[]>("get_proxies");
export const addProxiesBulk = (rawLines: string) =>
  invoke<SavedProxy[]>("add_proxies_bulk", { rawLines });
export const deleteProxy = (proxyId: string) =>
  invoke<SavedProxy[]>("delete_proxy", { proxyId });
export const checkSavedProxy = (proxyId: string) =>
  invoke<SavedProxy>("check_saved_proxy", { proxyId });
export const checkAllProxies = () => invoke<SavedProxy[]>("check_all_proxies");

export const bulkCreateProfiles = (params: {
  prefix: string;
  count: number;
  osPreset: string;
  tag: string;
  tagColor: string;
  assignFreeProxies: boolean;
}) => invoke<BrowserProfile[]>("bulk_create_profiles", params);

export const exportProfileZip = (profileId: string) =>
  invoke<string>("export_profile_zip", { profileId });
export const importProfileZip = (zipPath: string) =>
  invoke<BrowserProfile>("import_profile_zip", { zipPath });

export const startActionSync = (masterId: string, slaveIds: string[]) =>
  invoke<void>("start_action_sync", { masterId, slaveIds });
export const stopActionSync = () => invoke<void>("stop_action_sync");




