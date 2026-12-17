import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Circle,
  Gauge,
  Globe,
  Layers,
  Minus,
  Palette,
  Puzzle,
  Radio,
  Rocket,
  Search,
  Server,
  Shield,
  Square,
  Terminal,
  Workflow,
  X,
} from "lucide-react";
import {
  autoProbeStrategies,
  cancelAutomation,
  cancelProbe,
  checkAppUpdate,
  checkCamoufoxUpdate,
  checkZapretUpdate,
  clearLogs,
  connectZapret,
  createProfile,
  DEFAULT_BROWSER_ID,
  deleteAutomation,
  deleteProfile,
  disconnectZapret,
  focusEmbeddedProfile,
  getActiveBrowser,
  getAppVersion,
  getAutomations,
  getConfig,
  getDeletedProfiles,
  getEnvironmentStatus,
  getLogs,
  getProfiles,
  getProxies,
  getRunningProfiles,
  getStartupFlags,
  getZapretStatus,
  hideAllEmbedded,
  importChromeBookmarks,
  isTauri,
  launchProfile,
  onActiveBrowserChanged,
  onAppDownloadProgress,
  onAutomationHotkey,
  onAutomationProgress,
  onAutomationRecordedStep,
  onCamoufoxProgress,
  onGxTelemetry,
  onLogEntry,
  onProbeProgress,
  onProfileMenuAction,
  onRunningProfilesChanged,
  onZapretDownloadProgress,
  onZapretStatusChanged,
  purgeDeletedProfile,
  regenerateProfileFingerprint,
  restoreProfile,
  runAutomation,
  saveAutomation,
  setTelemetryActive,
  startActionSync,
  startAutomationRecording,
  stopActionSync,
  stopAutomationRecording,
  stopProfile,
  toggleProfileMenu,
  updateConfig,
  updateProfile,
  windowClose,
  windowMinimize,
  windowStartDragging,
  windowToggleMaximize,
} from "./api";
import { AutomationView } from "./components/AutomationView";
import { CommandPalette } from "./components/CommandPalette";
import { ExtensionsView } from "./components/ExtensionsView";
import { GxControlView } from "./components/GxControlView";
import { LogsUpdatesView } from "./components/LogsUpdatesView";
import { ProfilesView } from "./components/ProfilesView";
import { ProxiesView } from "./components/ProxiesView";
import { SessionTabStrip } from "./components/SessionTabStrip";
import { SetupWizard } from "./components/SetupWizard";
import { ThemePanelView } from "./components/ThemePanelView";
import { ZapretPanelView } from "./components/ZapretPanelView";
import type {
  AppConfig,
  AppReleaseInfo,
  AutomationProgress,
  AutomationScenario,
  BrowserProfile,
  CamoufoxDownloadProgress,
  CamoufoxReleaseInfo,
  DeletedProfileEntry,
  EnvironmentStatus,
  GxTelemetry,
  LogEntry,
  ProbeProgressPayload,
  SavedProxy,
  ZapretReleaseInfo,
  ZapretStatusSnapshot,
} from "./types";

type TabId =
  | "browser"
  | "profiles"
  | "proxies"
  | "automation"
  | "extensions"
  | "gx"
  | "zapret"
  | "themes"
  | "logs";

const DEFAULT_CONFIG: AppConfig = {
  accentColor: "#7a8f52",
  backgroundPreset: "nebula",
  customBgDataUrl: null,
  netLimitEnabled: false,
  netLimitMbps: 10,
  ramLimitEnabled: false,
  ramLimitGb: 4,
  ramHardLimit: false,
  cpuLimitEnabled: false,
  cpuLimitPercent: 50,
  selectedStrategy: null,
  cloudflareMode: "proxy",
  browserOnlyZapret: true,
  gameFilterEnabled: false,
  youtubeWsMode: "ws-disorder",
  testUrl: "https://discord.com/api/v10/gateway",
  minimizeToTray: true,
  autoConnectZapret: false,
  installedZapretVersion: null,
  installedCamoufoxVersion: null,
  onboardingCompleted: false,
};

const DEFAULT_ENV: EnvironmentStatus = {
  camoufoxInstalled: false,
  camoufoxVersion: null,
  zapretInstalled: false,
  cloudflareInstalled: false,
  zapretVersion: null,
  strategies: [],
  warpStatus: "notInstalled",
  hasBackup: false,
};

const DEFAULT_ZAPRET: ZapretStatusSnapshot = {
  phase: "disconnected",
  activeStrategy: null,
  latencyMs: null,
  errorMessage: null,
  warpStatus: "disconnected",
};

const DEFAULT_TELEMETRY: GxTelemetry = {
  ramUsedGb: 0,
  totalSystemRamGb: 16,
  cpuUsagePercent: 0,
  uploadMbps: 0,
  downloadMbps: 0,
  activeProfilesCount: 0,
};

export function App() {
  const [tab, setTab] = useState<TabId>("browser");
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [env, setEnv] = useState<EnvironmentStatus>(DEFAULT_ENV);
  const [profiles, setProfiles] = useState<BrowserProfile[]>([]);
  const [deletedProfiles, setDeletedProfiles] = useState<DeletedProfileEntry[]>(
    []
  );
  const [proxies, setProxies] = useState<SavedProxy[]>([]);
  const [syncActive, setSyncActive] = useState(false);
  const [automations, setAutomations] = useState<AutomationScenario[]>([]);
  const [automationProgress, setAutomationProgress] =
    useState<AutomationProgress | null>(null);
  const [recordingScenarioId, setRecordingScenarioId] = useState<string | null>(
    null
  );
  const [recordedCount, setRecordedCount] = useState(0);
  const [runningIds, setRunningIds] = useState<string[]>([]);
  const [openTabIds, setOpenTabIds] = useState<string[]>([]);
  const [zapretStatus, setZapretStatus] =
    useState<ZapretStatusSnapshot>(DEFAULT_ZAPRET);
  const [telemetry, setTelemetry] = useState<GxTelemetry>(DEFAULT_TELEMETRY);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [probeProgress, setProbeProgress] =
    useState<ProbeProgressPayload | null>(null);
  const [camoufoxProgress, setCamoufoxProgress] =
    useState<CamoufoxDownloadProgress | null>(null);
  const [zapretPct, setZapretPct] = useState(0);
  const [appDownloadPct, setAppDownloadPct] = useState(0);
  const [busyApp, setBusyApp] = useState(false);
  const [busyCamoufox, setBusyCamoufox] = useState(false);
  const [busyZapret, setBusyZapret] = useState(false);
  const [appVersion, setAppVersion] = useState("0.7.0");
  const [envLoaded, setEnvLoaded] = useState(false);
  const [showWizard, setShowWizard] = useState(false);
  const [cmdPaletteOpen, setCmdPaletteOpen] = useState(false);
  const [activeBrowserId, setActiveBrowserId] = useState<string | null>(null);
  const [lastProfileId, setLastProfileId] = useState<string>(DEFAULT_BROWSER_ID);
  const [appRelease, setAppRelease] = useState<AppReleaseInfo | null>(null);
  const [camoufoxRelease, setCamoufoxRelease] =
    useState<CamoufoxReleaseInfo | null>(null);
  const [zapretRelease, setZapretRelease] =
    useState<ZapretReleaseInfo | null>(null);

  const profileBtnRef = useRef<HTMLButtonElement | null>(null);
  const sessionRestoredRef = useRef(false);
  const runningIdsRef = useRef<string[]>([]);
  runningIdsRef.current = runningIds;
  const activeBrowserIdRef = useRef<string | null>(null);
  activeBrowserIdRef.current = activeBrowserId;
  const recordingScenarioIdRef = useRef<string | null>(null);
  recordingScenarioIdRef.current = recordingScenarioId;
  const automationRunningRef = useRef(false);
  automationRunningRef.current = Boolean(automationProgress?.running);
  const automationsRef = useRef<AutomationScenario[]>([]);
  automationsRef.current = automations;
  const lastUsedAtRef = useRef<Map<string, number>>(new Map());

  // Persist open profile tabs & last active profile across browser/PC restarts and updates
  useEffect(() => {
    if (!sessionRestoredRef.current) return;
    try {
      localStorage.setItem("rocketone_open_tabs_v1", JSON.stringify(openTabIds));
    } catch {}
  }, [openTabIds]);

  useEffect(() => {
    if (!sessionRestoredRef.current) return;
    try {
      localStorage.setItem("rocketone_last_profile_v1", lastProfileId);
    } catch {}
  }, [lastProfileId]);

  // Ensure every running profile is reflected in openTabIds (hibernated tabs stay in openTabIds!)
  useEffect(() => {
    if (runningIds.length === 0) return;
    setOpenTabIds((prev) => {
      let changed = false;
      const next = [...prev];
      for (const id of runningIds) {
        if (!next.includes(id)) {
          next.push(id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [runningIds]);

  // Track last-used timestamp whenever user switches profiles
  useEffect(() => {
    if (activeBrowserId) {
      lastUsedAtRef.current.set(activeBrowserId, Date.now());
    }
  }, [activeBrowserId]);

  // Auto-Hibernation (Chrome Memory Saver for profiles):
  // Keep up to 3 most recently used profiles hot in RAM; gracefully sleep older inactive (>60s)
  // profiles to 0 MB RAM while keeping their tabs & groups right in the top bar!
  useEffect(() => {
    if (!isTauri()) return;
    const timer = setInterval(() => {
      const running = runningIdsRef.current;
      const MAX_HOT_PROFILES = 3;
      if (running.length <= MAX_HOT_PROFILES) return;

      const now = Date.now();
      const active = activeBrowserIdRef.current;
      const candidates = running
        .filter((id) => id !== active)
        .map((id) => ({ id, lastUsed: lastUsedAtRef.current.get(id) ?? 0 }))
        .sort((a, b) => a.lastUsed - b.lastUsed);

      const excess = running.length - MAX_HOT_PROFILES;
      const toSleep = candidates
        .slice(0, excess)
        .filter((c) => now - c.lastUsed > 60_000);

      for (const item of toSleep) {
        stopProfile(item.id).catch(() => {});
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  // Sync dynamic CSS --accent variable whenever accentColor changes
  useEffect(() => {
    document.documentElement.style.setProperty("--accent", config.accentColor);
  }, [config.accentColor]);

  // Only enable heavy OS process scanning when user is actually viewing GX Control
  useEffect(() => {
    if (!isTauri()) return;
    setTelemetryActive(tab === "gx" && activeBrowserId === null).catch(() => {});
  }, [tab, activeBrowserId]);

  // Lightweight one-shot update check 4s after launch (zero polling / zero background load)
  useEffect(() => {
    if (!isTauri()) return;
    let mounted = true;
    const timer = setTimeout(() => {
      checkAppUpdate()
        .then((r) => mounted && setAppRelease(r))
        .catch(() => {});
      checkCamoufoxUpdate()
        .then((r) => mounted && setCamoufoxRelease(r))
        .catch(() => {});
      checkZapretUpdate()
        .then((r) => mounted && setZapretRelease(r))
        .catch(() => {});
    }, 4000);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, []);

  const refreshAll = useCallback(async () => {
    if (!isTauri()) return;
    const [c, e, p, dp, px, autos, r, z] = await Promise.all([
      getConfig(),
      getEnvironmentStatus(),
      getProfiles(),
      getDeletedProfiles(),
      getProxies(),
      getAutomations(),
      getRunningProfiles(),
      getZapretStatus(),
    ]);
    setConfig(c);
    setEnv(e);
    setEnvLoaded(true);
    setProfiles(p);
    setDeletedProfiles(dp);
    setProxies(px);
    setAutomations(autos);
    setRunningIds(r);
    setZapretStatus(z);
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let mounted = true;
    const unlisteners: Array<() => void> = [];

    (async () => {
      try {
        const [
          c,
          e,
          p,
          dp,
          px,
          autos,
          r,
          z,
          initialLogs,
          ver,
          activeNow,
          [startedInBackground, bootLaunchStarted],
        ] = await Promise.all([
          getConfig(),
          getEnvironmentStatus(),
          getProfiles(),
          getDeletedProfiles(),
          getProxies(),
          getAutomations(),
          getRunningProfiles(),
          getZapretStatus(),
          getLogs(),
          getAppVersion(),
          getActiveBrowser(),
          getStartupFlags(),
        ]);
        if (!mounted) return;
        setConfig(c);
        setEnv(e);
        setEnvLoaded(true);
        setProfiles(p);
        setDeletedProfiles(dp);
        setProxies(px);
        setAutomations(autos);
        setRunningIds(r);
        setZapretStatus(z);
        setLogs(initialLogs);
        setAppVersion(ver);

        // Restore all previously open profile tabs & groups (like Chrome session restore)
        let validSavedTabs: string[] = [];
        let savedLast: string | null = null;
        try {
          const rawTabs = localStorage.getItem("rocketone_open_tabs_v1");
          if (rawTabs) {
            const parsed = JSON.parse(rawTabs);
            if (Array.isArray(parsed)) {
              const profileIds = new Set(p.map((pr) => pr.id));
              validSavedTabs = parsed.filter(
                (id): id is string =>
                  typeof id === "string" &&
                  (id === DEFAULT_BROWSER_ID || profileIds.has(id))
              );
            }
          }
          const rawLast = localStorage.getItem("rocketone_last_profile_v1");
          if (
            rawLast &&
            (rawLast === DEFAULT_BROWSER_ID || p.some((pr) => pr.id === rawLast))
          ) {
            savedLast = rawLast;
          }
        } catch {}

        const initialTabs = Array.from(new Set([...validSavedTabs, ...r]));
        if (initialTabs.length > 0) {
          setOpenTabIds(initialTabs);
        }
        sessionRestoredRef.current = true;

        if (activeNow) {
          setActiveBrowserId(activeNow);
          setLastProfileId(activeNow);
          setTab("browser");
        } else if (!e.camoufoxInstalled && !c.onboardingCompleted) {
          setShowWizard(true);
        } else if (
          e.camoufoxInstalled &&
          r.length === 0 &&
          !startedInBackground &&
          !bootLaunchStarted
        ) {
          // Restore last active profile (with all other previously open profile tabs kept ready in top bar!)
          const targetToLaunch =
            (savedLast && initialTabs.includes(savedLast) ? savedLast : null) ??
            initialTabs[0] ??
            DEFAULT_BROWSER_ID;
          setLastProfileId(targetToLaunch);
          setTab("browser");
          launchProfile(targetToLaunch).catch(() => {});
        }
      } catch {
        if (mounted) setEnvLoaded(true);
      }

      unlisteners.push(
        await onGxTelemetry((t) => {
          if (mounted) setTelemetry(t);
        })
      );
      unlisteners.push(
        await onRunningProfilesChanged((ids) => {
          if (mounted) setRunningIds(ids);
        })
      );
      unlisteners.push(
        await onActiveBrowserChanged((pid) => {
          if (mounted) {
            setActiveBrowserId(pid);
            if (pid) {
              setLastProfileId(pid);
              setTab("browser");
            }
          }
        })
      );
      unlisteners.push(
        await onProfileMenuAction(({ action, profileId }) => {
          if (!mounted) return;
          if (action === "manage") {
            setShowWizard(false);
            setActiveBrowserId(null);
            setTab("profiles");
            hideAllEmbedded().catch(() => {});
          } else if (action === "switch" && profileId) {
            setShowWizard(false);
            setLastProfileId(profileId);
            setTab("browser");
            if (runningIdsRef.current.includes(profileId)) {
              setActiveBrowserId(profileId);
              focusEmbeddedProfile(profileId).catch(() => {});
            } else {
              launchProfile(profileId).catch(() => {});
            }
          }
        })
      );
      unlisteners.push(
        await onZapretStatusChanged((s) => {
          if (mounted) setZapretStatus(s);
        })
      );
      unlisteners.push(
        await onLogEntry((entry) => {
          if (mounted) setLogs((prev) => [...prev.slice(-299), entry]);
        })
      );
      unlisteners.push(
        await onProbeProgress((p) => {
          if (mounted) setProbeProgress(p);
        })
      );
      unlisteners.push(
        await onCamoufoxProgress((p) => {
          if (mounted) setCamoufoxProgress(p);
        })
      );
      unlisteners.push(
        await onZapretDownloadProgress((pct) => {
          if (mounted) setZapretPct(pct);
        })
      );
      unlisteners.push(
        await onAppDownloadProgress((pct) => {
          if (mounted) setAppDownloadPct(pct);
        })
      );
      unlisteners.push(
        await onAutomationProgress((p) => {
          if (mounted) setAutomationProgress(p);
        })
      );
      unlisteners.push(
        await onAutomationRecordedStep((step) => {
          if (!mounted) return;
          const recId = recordingScenarioIdRef.current;
          if (!recId) return;
          const target = automationsRef.current.find((s) => s.id === recId);
          if (!target) return;
          const updated: AutomationScenario = {
            ...target,
            steps: [...target.steps, step],
          };
          setRecordedCount((c) => c + 1);
          setAutomations((prev) =>
            prev.map((s) => (s.id === recId ? updated : s))
          );
          saveAutomation(updated)
            .then((list) => {
              if (mounted) setAutomations(list);
            })
            .catch(() => {});
        })
      );
    })();

    return () => {
      mounted = false;
      unlisteners.forEach((u) => u());
    };
  }, []);

  const handleChangeConfig = async (next: AppConfig) => {
    setConfig(next);
    if (isTauri()) {
      await updateConfig(next);
    }
  };

  const handleCreateProfile = async (input: {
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
  }) => {
    await createProfile(input);
    setProfiles(await getProfiles());
  };

  const handleUpdateProfile = async (profile: BrowserProfile) => {
    await updateProfile(profile);
    setProfiles(await getProfiles());
  };

  const handleDeleteProfile = async (id: string) => {
    setOpenTabIds((prev) => prev.filter((x) => x !== id));
    await deleteProfile(id);
    const [p, dp, r] = await Promise.all([
      getProfiles(),
      getDeletedProfiles(),
      getRunningProfiles(),
    ]);
    setProfiles(p);
    setDeletedProfiles(dp);
    setRunningIds(r);
  };

  const handleRestoreProfile = async (id: string) => {
    await restoreProfile(id);
    const [p, dp] = await Promise.all([getProfiles(), getDeletedProfiles()]);
    setProfiles(p);
    setDeletedProfiles(dp);
  };

  const handlePurgeDeletedProfile = async (id: string) => {
    await purgeDeletedProfile(id);
    setDeletedProfiles(await getDeletedProfiles());
  };

  const handleRegenFingerprint = async (id: string, osPreset: string) => {
    await regenerateProfileFingerprint(id, osPreset);
    setProfiles(await getProfiles());
  };

  const handleLaunchProfile = async (id: string) => {
    await launchProfile(id);
    setRunningIds(await getRunningProfiles());
  };

  const handleStopProfile = useCallback(async (id: string) => {
    setOpenTabIds((prev) => prev.filter((x) => x !== id));
    if (runningIdsRef.current.includes(id)) {
      await stopProfile(id);
      setRunningIds(await getRunningProfiles());
    }
  }, []);

  const handleConnectZapret = async () => {
    setZapretStatus((prev) => ({
      ...prev,
      phase: "startingZapret",
      errorMessage: null,
    }));
    try {
      const snap = await connectZapret(config.selectedStrategy);
      setZapretStatus(snap);
    } catch (err) {
      setZapretStatus((prev) => ({
        ...prev,
        phase: "error",
        errorMessage: String(err),
      }));
    }
  };

  const handleDisconnectZapret = async () => {
    setZapretStatus((prev) => ({
      ...prev,
      phase: "disconnecting",
      errorMessage: null,
    }));
    try {
      const snap = await disconnectZapret();
      setZapretStatus(snap);
    } catch (err) {
      setZapretStatus((prev) => ({
        ...prev,
        phase: "disconnected",
        errorMessage: String(err),
      }));
    }
  };

  const handleAutoProbe = async () => {
    setProbeProgress(null);
    try {
      await autoProbeStrategies(true);
      await refreshAll();
    } finally {
      setProbeProgress(null);
    }
  };

  const isZapretConnected = zapretStatus.phase === "connected";

  const backgroundStyle = (): React.CSSProperties => {
    const c = config.accentColor;
    if (config.backgroundPreset === "custom" && config.customBgDataUrl) {
      return {
        backgroundImage: `linear-gradient(rgba(10,11,13,0.72), rgba(10,11,13,0.88)), url(${config.customBgDataUrl})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
      };
    }
    if (config.backgroundPreset === "grid") {
      return {
        backgroundColor: "#0b0c0e",
        backgroundImage: `linear-gradient(${c}18 1px, transparent 1px), linear-gradient(90deg, ${c}18 1px, transparent 1px)`,
        backgroundSize: "36px 36px",
      };
    }
    if (config.backgroundPreset === "obsidian") {
      return {
        background: "radial-gradient(circle at 50% 0%, #1b1e23 0%, #090a0c 72%)",
      };
    }
    if (config.backgroundPreset === "waves") {
      return {
        background: `radial-gradient(ellipse at 50% 115%, ${c}44 0%, #0d0e11 55%, #090a0c 100%)`,
      };
    }
    return {
      background: `radial-gradient(circle at 18% 20%, ${c}2e 0%, transparent 45%), radial-gradient(circle at 85% 80%, ${c}22 0%, #0b0c0e 60%)`,
    };
  };

  const hasAnyUpdate = Boolean(
    appRelease?.updateAvailable ||
      camoufoxRelease?.updateAvailable ||
      zapretRelease?.updateAvailable
  );

  const navItems: Array<{
    id: TabId;
    label: string;
    icon: typeof Layers;
    dot?: boolean;
  }> = [
    { id: "profiles", label: "Профили", icon: Layers, dot: syncActive },
    { id: "proxies", label: "Прокси", icon: Server },
    {
      id: "automation",
      label: "Автоматизация",
      icon: Workflow,
      dot: Boolean(automationProgress?.running || recordingScenarioId),
    },
    { id: "extensions", label: "Расширения", icon: Puzzle },
    { id: "gx", label: "GX Control", icon: Gauge },
    { id: "zapret", label: "ZapretOne", icon: Shield, dot: isZapretConnected },
    { id: "themes", label: "Темы и фон", icon: Palette },
    { id: "logs", label: "Обновления и логи", icon: Terminal, dot: hasAnyUpdate },
  ];

  const activeOrLastId = activeBrowserId ?? lastProfileId;
  const isDefaultMode = activeOrLastId === DEFAULT_BROWSER_ID;
  const currentProfileObj = isDefaultMode
    ? null
    : profiles.find((p) => p.id === activeOrLastId) ?? null;

  const handleSwitchToProfile = useCallback(async (pid: string) => {
    setShowWizard(false);
    setLastProfileId(pid);
    setTab("browser");
    if (runningIdsRef.current.includes(pid)) {
      setActiveBrowserId(pid);
      if (isTauri()) await focusEmbeddedProfile(pid).catch(() => {});
    } else {
      try {
        await launchProfile(pid);
        setRunningIds(await getRunningProfiles());
      } catch {
        // logged in backend
      }
    }
  }, []);

  const handleStartSync = useCallback(
    async (masterId: string, slaveIds: string[]) => {
      if (!isTauri()) return;
      await startActionSync(masterId, slaveIds);
      setSyncActive(true);
      await handleSwitchToProfile(masterId);
    },
    [handleSwitchToProfile]
  );

  const handleStopSync = useCallback(async () => {
    if (!isTauri()) return;
    await stopActionSync().catch(() => {});
    setSyncActive(false);
  }, []);

  const handleStartRecording = useCallback(
    async (scenario: AutomationScenario) => {
      if (!isTauri()) return;
      const targetPid = scenario.targetProfileId || DEFAULT_BROWSER_ID;
      await startAutomationRecording(targetPid);
      setRecordingScenarioId(scenario.id);
      setRecordedCount(0);
      await handleSwitchToProfile(targetPid);
    },
    [handleSwitchToProfile]
  );

  const handleStopRecording = useCallback(async () => {
    if (!isTauri()) return;
    await stopAutomationRecording().catch(() => {});
    setRecordingScenarioId(null);
    setActiveBrowserId(null);
    setTab("automation");
    await hideAllEmbedded().catch(() => {});
  }, []);

  // Global F8 hotkey (unused in Windows & Firefox/Camoufox, never conflicts with typing):
  // - If a scenario is running -> Stop scenario
  // - If recording -> Stop recording and jump to Automation Studio
  // - Otherwise -> Start recording into the first scenario on the active profile
  const handleF8Hotkey = useCallback(() => {
    if (!isTauri()) return;
    if (automationRunningRef.current) {
      cancelAutomation().catch(() => {});
      return;
    }
    if (recordingScenarioIdRef.current) {
      handleStopRecording().catch(() => {});
      return;
    }
    const targetScenario = automationsRef.current[0];
    if (targetScenario) {
      handleStartRecording(targetScenario).catch(() => {});
    }
  }, [handleStartRecording, handleStopRecording]);

  const openCommandPalette = useCallback(() => {
    setCmdPaletteOpen(true);
    if (isTauri()) hideAllEmbedded().catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F8" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        handleF8Hotkey();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openCommandPalette();
      }
    };
    window.addEventListener("keydown", onKey);
    let unlisten: (() => void) | undefined;
    if (isTauri()) {
      onAutomationHotkey(() => handleF8Hotkey())
        .then((u) => {
          unlisten = u;
        })
        .catch(() => {});
    }
    return () => {
      window.removeEventListener("keydown", onKey);
      if (unlisten) unlisten();
    };
  }, [handleF8Hotkey, openCommandPalette]);

  const handleToggleProfileMenu = () => {
    if (!isTauri()) return;
    const rect = profileBtnRef.current?.getBoundingClientRect();
    const anchorRight = rect ? rect.right : window.innerWidth - 110;
    const anchorBottom = rect ? rect.bottom : 40;
    toggleProfileMenu(anchorRight, anchorBottom).catch(() => {});
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0b0c0e] text-zinc-100 overflow-hidden border-t-2 border-[var(--accent)]">
      {/* Unified Chrome/Opera GX-style Top Bar */}
      <header
        onMouseDown={(e) => {
          if (
            e.button === 0 &&
            e.detail === 1 &&
            (e.target as HTMLElement).hasAttribute("data-tauri-drag-region")
          ) {
            if (isTauri()) windowStartDragging().catch(() => {});
          }
        }}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).hasAttribute("data-tauri-drag-region")) {
            if (isTauri()) windowToggleMaximize().catch(() => {});
          }
        }}
        className="h-10 bg-[#090a0c] border-b border-zinc-800/80 pl-3 pr-1 flex items-center justify-between gap-2 shrink-0"
      >
        <div className="flex items-center gap-2 min-w-0 flex-1 h-full overflow-hidden">
          <button
            onClick={() => {
              if (activeBrowserId) {
                setActiveBrowserId(null);
                setTab("profiles");
                if (isTauri()) hideAllEmbedded().catch(() => {});
              } else {
                handleSwitchToProfile(lastProfileId);
              }
            }}
            className="flex items-center gap-2 pr-2 shrink-0 cursor-pointer"
            title="RocketOne"
          >
            <Rocket className="w-4 h-4 gx-accent-text" />
            <span className="text-xs font-bold tracking-wider uppercase text-white">
              Rocket<span className="gx-accent-text">One</span>
            </span>
          </button>

          {/* Chrome-style flex-adaptive, draggable & groupable session tabs */}
          <SessionTabStrip
            openTabIds={openTabIds}
            runningIds={runningIds}
            profiles={profiles}
            activeBrowserId={activeBrowserId}
            onSelect={handleSwitchToProfile}
            onClose={handleStopProfile}
          />

          {openTabIds.length === 0 && (
            <div data-tauri-drag-region className="flex-1 min-w-[28px] h-full" />
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] shrink-0">
          {/* Active Action Synchronizer quick stop pill */}
          {syncActive && (
            <button
              type="button"
              onClick={handleStopSync}
              className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-1.5 transition cursor-pointer shadow-lg shadow-rose-900/40"
              title="Остановить синхронизацию действий между профилями"
            >
              <Radio className="w-3 h-3 animate-pulse" />
              Синхр. · Стоп
            </button>
          )}

          {/* Active Macro Recorder quick stop pill */}
          {recordingScenarioId && (
            <button
              type="button"
              onClick={handleStopRecording}
              className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-red-600 hover:bg-red-500 text-white flex items-center gap-1.5 transition cursor-pointer shadow-lg shadow-red-900/40"
              title="Остановить запись действий и вернуться к сценарию (горячая клавиша F8)"
            >
              <Circle className="w-2.5 h-2.5 fill-current animate-pulse" />
              Запись · {recordedCount} ш. · Стоп (F8)
            </button>
          )}

          <button
            type="button"
            onClick={openCommandPalette}
            className="px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer flex items-center gap-1 border bg-zinc-900/90 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 border-zinc-800"
            title="Быстрый поиск и команды (Ctrl+K)"
          >
            <Search className="w-3 h-3" />
            <span className="hidden xl:inline text-[10px] text-zinc-500">Ctrl+K</span>
          </button>

          {/* Floating Profile & Mode Switcher (never dims or hides browser) */}
          <button
            ref={profileBtnRef}
            type="button"
            onClick={handleToggleProfileMenu}
            className="px-2.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer flex items-center gap-1.5 border bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border-zinc-800"
            title="Переключить режим или профиль (вкладки остальных сохраняются в памяти)"
          >
            {isDefaultMode ? (
              <Globe className="w-3 h-3 text-zinc-400 shrink-0" />
            ) : (
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{
                  backgroundColor:
                    currentProfileObj?.tagColor ?? "var(--accent)",
                }}
              />
            )}
            <span className="max-w-[115px] truncate">
              {isDefaultMode
                ? "Без профиля"
                : currentProfileObj?.name ?? "Профиль"}
            </span>
            <ChevronDown className="w-3 h-3 text-zinc-400" />
          </button>

          <button
            disabled={
              zapretStatus.phase === "startingZapret" ||
              zapretStatus.phase === "connectingCloudflare" ||
              zapretStatus.phase === "disconnecting"
            }
            onClick={() =>
              isZapretConnected ? handleDisconnectZapret() : handleConnectZapret()
            }
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer flex items-center gap-1.5 disabled:opacity-75 ${
              isZapretConnected
                ? "gx-accent-soft gx-accent-text border gx-accent-border"
                : zapretStatus.phase === "error"
                ? "bg-red-950/70 text-red-300 border border-red-800/60"
                : "bg-zinc-800/90 hover:bg-zinc-700 text-zinc-300"
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isZapretConnected
                  ? "gx-accent-bg"
                  : zapretStatus.phase === "startingZapret" ||
                    zapretStatus.phase === "connectingCloudflare"
                  ? "bg-amber-400 animate-pulse"
                  : zapretStatus.phase === "error"
                  ? "bg-red-400"
                  : "bg-zinc-500"
              }`}
            />
            {isZapretConnected
              ? "ZapretOne ВКЛ"
              : zapretStatus.phase === "startingZapret"
              ? "Zapret…"
              : zapretStatus.phase === "connectingCloudflare"
              ? "Cloudflare…"
              : zapretStatus.phase === "disconnecting"
              ? "Отключение…"
              : "ZapretOne ВЫКЛ"}
          </button>

          {/* Integrated Chrome/Opera GX Window Controls (native Rust commands) */}
          <div className="flex items-center ml-1 pl-1.5 border-l border-zinc-800/80">
            <button
              type="button"
              onClick={() => isTauri() && windowMinimize().catch(() => {})}
              className="w-8 h-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
              title="Свернуть"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => isTauri() && windowToggleMaximize().catch(() => {})}
              className="w-8 h-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
              title="Развернуть / Оконный режим"
            >
              <Square className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => isTauri() && windowClose().catch(() => {})}
              className="w-8 h-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-red-600/85 transition cursor-pointer"
              title="Закрыть"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Body: Opera GX Left Icon Rail + Stage */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        <aside className="w-14 bg-[#08090b] border-r border-zinc-800/80 flex flex-col items-center py-3 gap-2 shrink-0">
          {/* Quick return to active Browser session */}
          <button
            title="Браузер"
            onClick={() => {
              setShowWizard(false);
              handleSwitchToProfile(lastProfileId);
            }}
            className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition cursor-pointer ${
              tab === "browser" && !showWizard
                ? "gx-accent-soft gx-accent-text border gx-accent-border"
                : "text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900"
            }`}
          >
            {tab === "browser" && !showWizard && (
              <span className="absolute -left-2 top-2 bottom-2 w-1 rounded-r-full gx-accent-bg" />
            )}
            <Globe className="w-5 h-5" />
          </button>

          <div className="w-6 h-px bg-zinc-800/80 my-0.5" />

          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              !showWizard && activeBrowserId === null && tab === item.id;
            return (
              <button
                key={item.id}
                title={item.label}
                onClick={() => {
                  setShowWizard(false);
                  setActiveBrowserId(null);
                  setTab(item.id);
                  if (isTauri()) hideAllEmbedded().catch(() => {});
                }}
                className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition cursor-pointer ${
                  active
                    ? "gx-accent-soft gx-accent-text border gx-accent-border"
                    : "text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900"
                }`}
              >
                {active && (
                  <span className="absolute -left-2 top-2 bottom-2 w-1 rounded-r-full gx-accent-bg" />
                )}
                <Icon className="w-5 h-5" />
                {item.dot && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full gx-accent-bg" />
                )}
              </button>
            );
          })}
        </aside>

        <main
          className="flex-1 min-w-0 h-full overflow-hidden"
          style={tab === "browser" ? { background: "#0b0c0e" } : backgroundStyle()}
        >
          {showWizard ? (
            <SetupWizard
              env={env}
              config={config}
              camoufoxProgress={camoufoxProgress}
              zapretPct={zapretPct}
              onRefresh={refreshAll}
              onClose={() => setShowWizard(false)}
            />
          ) : tab === "browser" ? (
            <div className="h-full w-full flex flex-col items-center justify-center gap-3 text-zinc-500 select-none">
              <Rocket className="w-8 h-8 gx-accent-text opacity-70" />
              <div className="text-xs font-medium text-zinc-400">
                {!envLoaded || env.camoufoxInstalled
                  ? "Запуск браузера…"
                  : "Движок Camoufox не установлен"}
              </div>
              {envLoaded && env.camoufoxInstalled && (
                <button
                  type="button"
                  onClick={() => handleSwitchToProfile(lastProfileId)}
                  className="px-4 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 transition cursor-pointer"
                >
                  Открыть браузер
                </button>
              )}
              {envLoaded && !env.camoufoxInstalled && (
                <button
                  type="button"
                  onClick={() => setShowWizard(true)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-white gx-accent-bg cursor-pointer"
                >
                  Установить движок
                </button>
              )}
            </div>
          ) : tab === "profiles" ? (
            <ProfilesView
              profiles={profiles}
              deletedProfiles={deletedProfiles}
              proxies={proxies}
              runningIds={runningIds}
              openTabIds={openTabIds}
              env={env}
              syncActive={syncActive}
              onLaunch={handleLaunchProfile}
              onStop={handleStopProfile}
              onCreate={handleCreateProfile}
              onUpdate={handleUpdateProfile}
              onDelete={handleDeleteProfile}
              onRestore={handleRestoreProfile}
              onPurgeDeleted={handlePurgeDeletedProfile}
              onRegenerateFingerprint={handleRegenFingerprint}
              onProfilesReload={async () => {
                if (isTauri()) setProfiles(await getProfiles());
              }}
              onStartSync={handleStartSync}
              onStopSync={handleStopSync}
              onOpenWizard={() => setShowWizard(true)}
            />
          ) : tab === "proxies" ? (
            <ProxiesView
              proxies={proxies}
              profiles={profiles}
              onProxiesChanged={setProxies}
            />
          ) : tab === "automation" ? (
            <AutomationView
              scenarios={automations}
              profiles={profiles}
              runningProfileIds={runningIds}
              progress={automationProgress}
              recordingScenarioId={recordingScenarioId}
              recordedCount={recordedCount}
              onSave={async (sc) => {
                if (isTauri()) {
                  setAutomations(await saveAutomation(sc));
                }
              }}
              onDelete={async (id) => {
                if (isTauri()) {
                  setAutomations(await deleteAutomation(id));
                }
              }}
              onRun={async (id) => {
                if (isTauri()) {
                  await runAutomation(id);
                }
              }}
              onCancel={async () => {
                if (isTauri()) {
                  await cancelAutomation();
                }
              }}
              onStartRecording={handleStartRecording}
              onStopRecording={handleStopRecording}
              onLaunchProfile={handleLaunchProfile}
            />
          ) : tab === "extensions" ? (
            <ExtensionsView profiles={profiles} onRefreshLogs={refreshAll} />
          ) : tab === "gx" ? (
            <GxControlView
              config={config}
              telemetry={telemetry}
              onChangeConfig={handleChangeConfig}
            />
          ) : tab === "zapret" ? (
            <ZapretPanelView
              status={zapretStatus}
              env={env}
              config={config}
              probeProgress={probeProgress}
              onConnect={handleConnectZapret}
              onDisconnect={handleDisconnectZapret}
              onAutoProbe={handleAutoProbe}
              onCancelProbe={() => cancelProbe()}
              onChangeConfig={handleChangeConfig}
              onOpenWizard={() => setShowWizard(true)}
            />
          ) : tab === "themes" ? (
            <ThemePanelView
              config={config}
              onChangeConfig={handleChangeConfig}
            />
          ) : (
            <LogsUpdatesView
              env={env}
              config={config}
              appVersion={appVersion}
              logs={logs}
              camoufoxProgress={camoufoxProgress}
              zapretPct={zapretPct}
              appDownloadPct={appDownloadPct}
              busyApp={busyApp}
              busyCamoufox={busyCamoufox}
              busyZapret={busyZapret}
              onSetBusyApp={(v) => {
                setBusyApp(v);
                if (!v) setAppDownloadPct(0);
              }}
              onSetBusyCamoufox={(v) => {
                setBusyCamoufox(v);
                if (!v) setCamoufoxProgress(null);
              }}
              onSetBusyZapret={(v) => {
                setBusyZapret(v);
                if (!v) setZapretPct(0);
              }}
              appRelease={appRelease}
              camoufoxRelease={camoufoxRelease}
              zapretRelease={zapretRelease}
              onChangeConfig={handleChangeConfig}
              onSetAppRelease={setAppRelease}
              onSetCamoufoxRelease={setCamoufoxRelease}
              onSetZapretRelease={setZapretRelease}
              onRefreshEnv={refreshAll}
              onClearLogs={async () => {
                if (isTauri()) await clearLogs();
                setLogs([]);
              }}
              onOpenWizard={() => setShowWizard(true)}
            />
          )}
        </main>
      </div>

      <CommandPalette
        open={cmdPaletteOpen}
        onClose={() => {
          setCmdPaletteOpen(false);
          if (tab === "browser" && isTauri()) {
            focusEmbeddedProfile(lastProfileId).catch(() => {});
          }
        }}
        profiles={profiles}
        runningIds={runningIds}
        automations={automations}
        isZapretConnected={isZapretConnected}
        onOpenProfile={(pid) => {
          handleSwitchToProfile(pid);
        }}
        onToggleZapret={() => {
          if (isZapretConnected) handleDisconnectZapret();
          else handleConnectZapret();
        }}
        onRunAutomation={(scId) => {
          if (isTauri()) runAutomation(scId).catch(() => {});
        }}
        onNavigate={(nextTab) => {
          setShowWizard(false);
          setActiveBrowserId(null);
          setTab((nextTab === "theme" ? "themes" : nextTab) as TabId);
          if (isTauri()) hideAllEmbedded().catch(() => {});
        }}
        onImportChromeBookmarks={() => {
          if (isTauri()) importChromeBookmarks().then(() => refreshAll()).catch(() => {});
        }}
      />
    </div>
  );
}

export default App;
