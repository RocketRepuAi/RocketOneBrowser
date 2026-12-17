export interface ProfileFingerprint {
  osPreset: "windows" | "macos" | "linux" | string;
  userAgent: string;
  platform: string;
  oscpu?: string;
  screenWidth: number;
  screenHeight: number;
  cpuCores: number;
  deviceMemory?: number;
  devicePixelRatio?: number;
  timezone: string;
  language: string;
  geoLatitude?: number | null;
  geoLongitude?: number | null;
  webrtcIp?: string | null;
  webglVendor: string;
  webglRenderer: string;
  canvasOffset: number;
  customUserAgent?: boolean;
}

export interface CreateProfilePayload {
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
  userAgent?: string | null;
  oscpu?: string | null;
  screenWidth?: number | null;
  screenHeight?: number | null;
  cpuCores?: number | null;
  deviceMemory?: number | null;
  devicePixelRatio?: number | null;
  webglVendor?: string | null;
  webglRenderer?: string | null;
  initialCookies?: string | null;
  notes: string;
}

export type ProfileStatus = "new" | "warming" | "ready" | "active" | "checkpoint";

export interface BrowserProfile {
  id: string;
  name: string;
  tag: string;
  tagColor: string;
  status?: ProfileStatus | string;
  networkMode: "zapretone" | "direct" | "custom" | string;
  customProxy: string;
  notes: string;
  createdAt: string;
  fingerprint: ProfileFingerprint;
}

export interface DeletedProfileEntry {
  profile: BrowserProfile;
  deletedAt: string;
}

export interface AppConfig {
  accentColor: string;
  backgroundPreset: "nebula" | "grid" | "obsidian" | "waves" | "custom" | string;
  customBgDataUrl: string | null;

  netLimitEnabled: boolean;
  netLimitMbps: number;
  ramLimitEnabled: boolean;
  ramLimitGb: number;
  ramHardLimit: boolean;
  cpuLimitEnabled: boolean;
  cpuLimitPercent: number;

  selectedStrategy: string | null;
  cloudflareMode: string;
  browserOnlyZapret: boolean;
  gameFilterEnabled: boolean;
  youtubeWsMode: string;
  testUrl: string;

  minimizeToTray: boolean;
  startupBoost?: boolean;
  profileSleepMinutes?: number;
  autoConnectZapret: boolean;
  installedZapretVersion: string | null;
  installedCamoufoxVersion: string | null;
  onboardingCompleted: boolean;
}

export interface ProxyCheckResult {
  ok: boolean;
  ip: string | null;
  country: string | null;
  countryCode: string | null;
  city: string | null;
  timezone: string | null;
  language: string | null;
  lat?: number | null;
  lon?: number | null;
  latencyMs: number | null;
  error: string | null;
}

export interface SavedProxy {
  id: string;
  name: string;
  url: string;
  ip?: string | null;
  country?: string | null;
  countryCode?: string | null;
  city?: string | null;
  timezone?: string | null;
  language?: string | null;
  lat?: number | null;
  lon?: number | null;
  latencyMs?: number | null;
  status: "unchecked" | "ok" | "error" | string;
  lastError?: string | null;
}

export interface CatalogExtension {
  slug: string;
  addonId: string;
  name: string;
  description: string;
  category: string;
  installedGlobal: boolean;
}

export type ConnectionPhase =
  | "disconnected"
  | "startingZapret"
  | "connectingCloudflare"
  | "probing"
  | "connected"
  | "disconnecting"
  | "error";

export type WarpStatus =
  | "connected"
  | "connecting"
  | "disconnected"
  | "registrationMissing"
  | "notInstalled"
  | { unknown: string };

export interface EnvironmentStatus {
  camoufoxInstalled: boolean;
  camoufoxVersion: string | null;
  zapretInstalled: boolean;
  cloudflareInstalled: boolean;
  zapretVersion: string | null;
  strategies: string[];
  warpStatus: WarpStatus;
  hasBackup: boolean;
}

export interface ZapretStatusSnapshot {
  phase: ConnectionPhase;
  activeStrategy: string | null;
  latencyMs: number | null;
  errorMessage: string | null;
  warpStatus: WarpStatus;
}

export interface GxTelemetry {
  ramUsedGb: number;
  totalSystemRamGb: number;
  cpuUsagePercent: number;
  uploadMbps: number;
  downloadMbps: number;
  activeProfilesCount: number;
}

export interface CamoufoxDownloadProgress {
  percent: number;
  downloadedMb: number;
  totalMb: number;
  stage: string;
}

export interface CamoufoxReleaseInfo {
  tagName: string;
  zipUrl: string | null;
  htmlUrl: string;
  installedVersion: string | null;
  updateAvailable: boolean;
}

export interface ZapretReleaseInfo {
  tagName: string;
  name: string;
  publishedAt: string | null;
  zipUrl: string | null;
  htmlUrl: string;
  installedVersion: string | null;
  updateAvailable: boolean;
  hasBackup: boolean;
}

export interface AppReleaseInfo {
  currentVersion: string;
  latestVersion: string;
  installerUrl: string | null;
  htmlUrl: string;
  updateAvailable: boolean;
}

export interface LogEntry {
  timestamp: string;
  level: string;
  message: string;
}

export interface ProbeResult {
  strategy: string;
  success: boolean;
  latencyMs: number | null;
  error: string | null;
}

export interface ProbeProgressPayload {
  currentIndex: number;
  total: number;
  currentStrategy: string;
  results: ProbeResult[];
}

export type AutomationStepKind =
  | "goto"
  | "wait"
  | "waitRandom"
  | "humanScroll"
  | "clickRandomLink"
  | "waitFor"
  | "click"
  | "type"
  | "scroll"
  | "key";

export interface AutomationStep {
  id: string;
  kind: AutomationStepKind | string;
  label: string;
  url: string;
  selector: string;
  matchBy: "css" | "text" | string;
  text: string;
  clearFirst: boolean;
  pressEnter: boolean;
  humanType?: boolean;
  allowExternal?: boolean;
  ms: number;
  minMs?: number;
  maxMs?: number;
  timeoutMs: number;
  scrollMode: "down" | "up" | "bottom" | "top" | "toElement" | string;
  pixels: number;
  key: string;
}

export interface AutomationScenario {
  id: string;
  name: string;
  description: string;
  targetProfileId: string;
  targetProfileIds?: string[];
  variablesCsv?: string;
  scheduleEnabled?: boolean;
  scheduleMinutes?: number;
  repeatCount: number;
  steps: AutomationStep[];
  updatedAt: string;
}

export interface AutomationStepLog {
  stepIndex: number;
  repeat: number;
  stepLabel: string;
  status: "running" | "ok" | "error" | string;
  detail: string;
  durationMs: number;
}

export interface AutomationProgress {
  scenarioId: string;
  running: boolean;
  currentRepeat: number;
  totalRepeats: number;
  currentStepIndex: number;
  totalSteps: number;
  stepLabel: string;
  status: "running" | "done" | "cancelled" | "error" | string;
  message: string;
  stepLogs?: AutomationStepLog[];
}

