import { useCallback, useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ChevronDown,
  Gauge,
  Globe,
  Layers,
  Minus,
  Palette,
  Rocket,
  Shield,
  Square,
  Terminal,
  X,
} from "lucide-react";
import {
  autoProbeStrategies,
  cancelProbe,
  checkAppUpdate,
  checkCamoufoxUpdate,
  checkZapretUpdate,
  clearLogs,
  connectZapret,
  createProfile,
  deleteProfile,
  disconnectZapret,
  focusEmbeddedProfile,
  getAppVersion,
  getConfig,
  getEnvironmentStatus,
  getLogs,
  getProfiles,
  getRunningProfiles,
  getZapretStatus,
  hideAllEmbedded,
  isTauri,
  launchProfile,
  onActiveBrowserChanged,
  onAppDownloadProgress,
  onCamoufoxProgress,
  onGxTelemetry,
  onLogEntry,
  onProbeProgress,
  onRunningProfilesChanged,
  onZapretDownloadProgress,
  onZapretStatusChanged,
  regenerateProfileFingerprint,
  stopProfile,
  updateConfig,
} from "./api";
import { GxControlView } from "./components/GxControlView";
import { LogsUpdatesView } from "./components/LogsUpdatesView";
import { ProfilesView } from "./components/ProfilesView";
import { SetupWizard } from "./components/SetupWizard";
import { ThemePanelView } from "./components/ThemePanelView";
import { ZapretPanelView } from "./components/ZapretPanelView";
import type {
  AppConfig,
  AppReleaseInfo,
  BrowserProfile,
  CamoufoxDownloadProgress,
  CamoufoxReleaseInfo,
  EnvironmentStatus,
  GxTelemetry,
  LogEntry,
  ProbeProgressPayload,
  ZapretReleaseInfo,
  ZapretStatusSnapshot,
} from "./types";

type TabId = "profiles" | "gx" | "zapret" | "themes" | "logs";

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
  cloudflareMode: "warp",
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
  const [tab, setTab] = useState<TabId>("profiles");
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [env, setEnv] = useState<EnvironmentStatus>(DEFAULT_ENV);
  const [profiles, setProfiles] = useState<BrowserProfile[]>([]);
  const [runningIds, setRunningIds] = useState<string[]>([]);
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
  const [appVersion, setAppVersion] = useState("0.2.0");
  const [showWizard, setShowWizard] = useState(false);
  const [activeBrowserId, setActiveBrowserId] = useState<string | null>(null);
  const [lastProfileId, setLastProfileId] = useState<string | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [appRelease, setAppRelease] = useState<AppReleaseInfo | null>(null);
  const [camoufoxRelease, setCamoufoxRelease] =
    useState<CamoufoxReleaseInfo | null>(null);
  const [zapretRelease, setZapretRelease] =
    useState<ZapretReleaseInfo | null>(null);

  // Sync dynamic CSS --accent variable whenever accentColor changes
  useEffect(() => {
    document.documentElement.style.setProperty("--accent", config.accentColor);
  }, [config.accentColor]);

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
    const [c, e, p, r, z] = await Promise.all([
      getConfig(),
      getEnvironmentStatus(),
      getProfiles(),
      getRunningProfiles(),
      getZapretStatus(),
    ]);
    setConfig(c);
    setEnv(e);
    setProfiles(p);
    setRunningIds(r);
    setZapretStatus(z);
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let mounted = true;
    const unlisteners: Array<() => void> = [];

    (async () => {
      const [c, e, p, r, z, initialLogs, ver] = await Promise.all([
        getConfig(),
        getEnvironmentStatus(),
        getProfiles(),
        getRunningProfiles(),
        getZapretStatus(),
        getLogs(),
        getAppVersion(),
      ]);
      if (!mounted) return;
      setConfig(c);
      setEnv(e);
      setProfiles(p);
      setRunningIds(r);
      setZapretStatus(z);
      setLogs(initialLogs);
      setAppVersion(ver);

      if (!e.camoufoxInstalled && !c.onboardingCompleted) {
        setShowWizard(true);
      } else if (e.camoufoxInstalled && p.length > 0 && r.length === 0) {
        // Chrome-like startup: immediately open default profile with restored previous tabs!
        const defaultId = p[0].id;
        setLastProfileId(defaultId);
        launchProfile(defaultId).catch(() => {});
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
            if (pid) setLastProfileId(pid);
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
    networkMode: string;
    customProxy: string;
    osPreset: string;
    notes: string;
  }) => {
    await createProfile(input);
    setProfiles(await getProfiles());
  };

  const handleDeleteProfile = async (id: string) => {
    await deleteProfile(id);
    setProfiles(await getProfiles());
    setRunningIds(await getRunningProfiles());
  };

  const handleRegenFingerprint = async (id: string, osPreset: string) => {
    await regenerateProfileFingerprint(id, osPreset);
    setProfiles(await getProfiles());
  };

  const handleLaunchProfile = async (id: string) => {
    await launchProfile(id);
    setRunningIds(await getRunningProfiles());
  };

  const handleStopProfile = async (id: string) => {
    await stopProfile(id);
    setRunningIds(await getRunningProfiles());
  };

  const handleConnectZapret = async () => {
    try {
      await connectZapret(config.selectedStrategy);
      await refreshAll();
    } catch {
      await refreshAll();
    }
  };

  const handleDisconnectZapret = async () => {
    try {
      await disconnectZapret();
      await refreshAll();
    } catch {
      await refreshAll();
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
    { id: "profiles", label: "Профили", icon: Layers },
    { id: "gx", label: "GX Control", icon: Gauge },
    { id: "zapret", label: "ZapretOne", icon: Shield, dot: isZapretConnected },
    { id: "themes", label: "Темы и фон", icon: Palette },
    { id: "logs", label: "Обновления и логи", icon: Terminal, dot: hasAnyUpdate },
  ];

  const currentProfileObj =
    profiles.find((p) => p.id === (activeBrowserId ?? lastProfileId)) ??
    profiles[0] ??
    null;

  const handleSwitchToProfile = async (pid: string) => {
    setProfileMenuOpen(false);
    setShowWizard(false);
    setLastProfileId(pid);
    if (runningIds.includes(pid)) {
      setActiveBrowserId(pid);
      if (isTauri()) await focusEmbeddedProfile(pid).catch(() => {});
    } else {
      await handleLaunchProfile(pid);
    }
  };

  const handleToggleProfileMenu = () => {
    if (!profileMenuOpen) {
      // Hide browser overlay while choosing profile so dropdown is cleanly clickable
      if (isTauri()) hideAllEmbedded().catch(() => {});
      setProfileMenuOpen(true);
    } else {
      setProfileMenuOpen(false);
      const restoreId = lastProfileId ?? runningIds[0];
      if (restoreId && runningIds.includes(restoreId)) {
        setActiveBrowserId(restoreId);
        if (isTauri()) focusEmbeddedProfile(restoreId).catch(() => {});
      }
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0b0c0e] text-zinc-100 overflow-hidden border-t-2 border-[var(--accent)]">
      {/* Unified Chrome/Opera GX-style Draggable Top Bar */}
      <header
        data-tauri-drag-region
        onDoubleClick={() => {
          if (isTauri()) getCurrentWindow().toggleMaximize().catch(() => {});
        }}
        className="h-10 bg-[#090a0c] border-b border-zinc-800/80 pl-3 pr-1 flex items-center justify-between gap-3 shrink-0"
      >
        <div
          data-tauri-drag-region
          className="flex items-center gap-2 min-w-0 overflow-x-auto flex-1 h-full"
        >
          <button
            onClick={() => {
              setProfileMenuOpen(false);
              if (activeBrowserId) {
                setActiveBrowserId(null);
                if (isTauri()) hideAllEmbedded().catch(() => {});
              } else if (lastProfileId && runningIds.includes(lastProfileId)) {
                setActiveBrowserId(lastProfileId);
                if (isTauri()) focusEmbeddedProfile(lastProfileId).catch(() => {});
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

          {/* Quick tabs for already-cached open profiles */}
          {runningIds.length > 1 && (
            <div className="flex items-center gap-1.5 pl-2 border-l border-zinc-800">
              {runningIds.map((rid) => {
                const prof = profiles.find((p) => p.id === rid);
                if (!prof) return null;
                const isActiveTab = activeBrowserId === rid;
                return (
                  <div
                    key={rid}
                    onClick={() => handleSwitchToProfile(rid)}
                    className={`flex items-center gap-2 px-2.5 py-1 rounded-t-lg text-xs cursor-pointer transition border ${
                      isActiveTab
                        ? "bg-[#15181d] text-white gx-accent-border border-b-transparent"
                        : "bg-[#0e1014] text-zinc-400 border-zinc-800/80 hover:text-zinc-200"
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: prof.tagColor }}
                    />
                    <span className="max-w-[110px] truncate font-medium">
                      {prof.name}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleStopProfile(rid);
                      }}
                      className="text-zinc-500 hover:text-red-400 cursor-pointer"
                      title="Закрыть профиль"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] shrink-0">
          {/* Profile Switcher Dropdown (replaces old RAM counter) */}
          <button
            type="button"
            onClick={handleToggleProfileMenu}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer flex items-center gap-1.5 border ${
              profileMenuOpen
                ? "gx-accent-soft text-white gx-accent-border"
                : "bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border-zinc-800"
            }`}
            title="Переключить профиль (вкладки остальных профилей сохраняются в памяти)"
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{
                backgroundColor: currentProfileObj?.tagColor ?? "var(--accent)",
              }}
            />
            <span className="max-w-[110px] truncate">
              {currentProfileObj?.name ?? "Профиль"}
            </span>
            <ChevronDown className="w-3 h-3 text-zinc-400" />
          </button>

          <button
            onClick={() =>
              isZapretConnected ? handleDisconnectZapret() : handleConnectZapret()
            }
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer flex items-center gap-1.5 ${
              isZapretConnected
                ? "gx-accent-soft gx-accent-text border gx-accent-border"
                : "bg-zinc-800/90 hover:bg-zinc-700 text-zinc-300"
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isZapretConnected ? "gx-accent-bg" : "bg-zinc-500"
              }`}
            />
            {isZapretConnected ? "ZapretOne ВКЛ" : "ZapretOne ВЫКЛ"}
          </button>

          {/* Integrated Chrome/Opera GX Window Controls */}
          <div className="flex items-center ml-1 pl-1.5 border-l border-zinc-800/80">
            <button
              type="button"
              onClick={() => isTauri() && getCurrentWindow().minimize().catch(() => {})}
              className="w-8 h-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
              title="Свернуть"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => isTauri() && getCurrentWindow().toggleMaximize().catch(() => {})}
              className="w-8 h-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
              title="Развернуть"
            >
              <Square className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => isTauri() && getCurrentWindow().close().catch(() => {})}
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
              setProfileMenuOpen(false);
              setShowWizard(false);
              const target = lastProfileId ?? runningIds[0] ?? profiles[0]?.id;
              if (target) {
                handleSwitchToProfile(target);
              }
            }}
            className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition cursor-pointer ${
              activeBrowserId !== null && !profileMenuOpen
                ? "gx-accent-soft gx-accent-text border gx-accent-border"
                : "text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900"
            }`}
          >
            {activeBrowserId !== null && !profileMenuOpen && (
              <span className="absolute -left-2 top-2 bottom-2 w-1 rounded-r-full gx-accent-bg" />
            )}
            <Globe className="w-5 h-5" />
          </button>

          <div className="w-6 h-px bg-zinc-800/80 my-0.5" />

          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              !showWizard &&
              !profileMenuOpen &&
              activeBrowserId === null &&
              tab === item.id;
            return (
              <button
                key={item.id}
                title={item.label}
                onClick={() => {
                  setProfileMenuOpen(false);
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

        {/* Profile Switcher Dropdown Overlay */}
        {profileMenuOpen && (
          <div
            onClick={handleToggleProfileMenu}
            className="absolute inset-0 left-14 bg-black/55 backdrop-blur-xs z-40 flex justify-end items-start p-3"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-72 bg-[#121418] border gx-accent-border rounded-2xl p-3 shadow-2xl space-y-2"
            >
              <div className="px-2 pt-1 pb-1.5 border-b border-zinc-800/80 flex items-center justify-between">
                <span className="text-xs font-semibold text-white">
                  Переключение профиля
                </span>
                <span className="text-[10px] text-zinc-500">
                  Вкладки кэшируются
                </span>
              </div>

              <div className="space-y-1 max-h-72 overflow-y-auto">
                {profiles.map((p) => {
                  const isCached = runningIds.includes(p.id);
                  const isCurrent = (activeBrowserId ?? lastProfileId) === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleSwitchToProfile(p.id)}
                      className={`w-full px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                        isCurrent
                          ? "gx-accent-soft border gx-accent-border text-white"
                          : "hover:bg-zinc-800/80 text-zinc-300 border border-transparent"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: p.tagColor }}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">
                            {p.name}
                          </div>
                          <div className="text-[10px] text-zinc-500 truncate">
                            {p.tag} • {p.fingerprint.osPreset.toUpperCase()}
                          </div>
                        </div>
                      </div>

                      {isCached && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-950/80 text-emerald-400 border border-emerald-800/50 shrink-0">
                          В памяти
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="pt-1.5 border-t border-zinc-800/80">
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    setActiveBrowserId(null);
                    setTab("profiles");
                  }}
                  className="w-full py-2 rounded-lg text-xs font-medium text-zinc-300 hover:text-white bg-zinc-800/80 hover:bg-zinc-700 transition cursor-pointer"
                >
                  Управление профилями…
                </button>
              </div>
            </div>
          </div>
        )}

        <main
          className="flex-1 min-w-0 h-full overflow-hidden"
          style={backgroundStyle()}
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
          ) : tab === "profiles" ? (
            <ProfilesView
              profiles={profiles}
              runningIds={runningIds}
              env={env}
              onLaunch={handleLaunchProfile}
              onStop={handleStopProfile}
              onCreate={handleCreateProfile}
              onDelete={handleDeleteProfile}
              onRegenerateFingerprint={handleRegenFingerprint}
              onOpenWizard={() => setShowWizard(true)}
            />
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
              appVersion={appVersion}
              logs={logs}
              camoufoxProgress={camoufoxProgress}
              zapretPct={zapretPct}
              appDownloadPct={appDownloadPct}
              appRelease={appRelease}
              camoufoxRelease={camoufoxRelease}
              zapretRelease={zapretRelease}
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
    </div>
  );
}

export default App;
