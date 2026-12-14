import { useState } from "react";
import {
  CheckCircle2,
  CloudDownload,
  Loader2,
  RefreshCw,
  Rocket,
  Trash2,
  Wand2,
} from "lucide-react";
import {
  checkAppUpdate,
  checkCamoufoxUpdate,
  checkZapretUpdate,
  installAppUpdate,
  installOrUpdateCamoufox,
  installOrUpdateZapret,
} from "../api";
import type {
  AppConfig,
  AppReleaseInfo,
  CamoufoxDownloadProgress,
  CamoufoxReleaseInfo,
  EnvironmentStatus,
  LogEntry,
  ZapretReleaseInfo,
} from "../types";

interface LogsUpdatesViewProps {
  env: EnvironmentStatus;
  config: AppConfig;
  appVersion: string;
  logs: LogEntry[];
  camoufoxProgress: CamoufoxDownloadProgress | null;
  zapretPct: number;
  appDownloadPct: number;
  busyApp: boolean;
  busyCamoufox: boolean;
  busyZapret: boolean;
  onSetBusyApp: (v: boolean) => void;
  onSetBusyCamoufox: (v: boolean) => void;
  onSetBusyZapret: (v: boolean) => void;
  appRelease: AppReleaseInfo | null;
  camoufoxRelease: CamoufoxReleaseInfo | null;
  zapretRelease: ZapretReleaseInfo | null;
  onChangeConfig: (next: AppConfig) => Promise<void>;
  onSetAppRelease: (r: AppReleaseInfo | null) => void;
  onSetCamoufoxRelease: (r: CamoufoxReleaseInfo | null) => void;
  onSetZapretRelease: (r: ZapretReleaseInfo | null) => void;
  onRefreshEnv: () => Promise<void>;
  onClearLogs: () => void;
  onOpenWizard: () => void;
}

export function LogsUpdatesView({
  env,
  config,
  appVersion,
  logs,
  camoufoxProgress,
  zapretPct,
  appDownloadPct,
  busyApp: busyAppProp,
  busyCamoufox: busyCamoufoxProp,
  busyZapret: busyZapretProp,
  onSetBusyApp,
  onSetBusyCamoufox,
  onSetBusyZapret,
  appRelease,
  camoufoxRelease,
  zapretRelease,
  onChangeConfig,
  onSetAppRelease,
  onSetCamoufoxRelease,
  onSetZapretRelease,
  onRefreshEnv,
  onClearLogs,
  onOpenWizard,
}: LogsUpdatesViewProps) {
  const [checkingApp, setCheckingApp] = useState(false);
  const [checkingCamoufox, setCheckingCamoufox] = useState(false);
  const [checkingZapret, setCheckingZapret] = useState(false);

  const busyApp = busyAppProp || (appDownloadPct > 0 && appDownloadPct < 100);
  const busyCamoufox =
    busyCamoufoxProp ||
    (camoufoxProgress !== null &&
      camoufoxProgress.percent > 0 &&
      camoufoxProgress.percent < 100);
  const busyZapret = busyZapretProp || (zapretPct > 0 && zapretPct < 100);

  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const handleCheckApp = async () => {
    setErr(null);
    setNote(null);
    setCheckingApp(true);
    try {
      const r = await checkAppUpdate();
      onSetAppRelease(r);
      setNote(
        r.updateAvailable
          ? `Доступна новая версия RocketOne v${r.latestVersion}`
          : `У вас установлена последняя версия RocketOne v${r.currentVersion}`
      );
    } catch (e) {
      setErr(String(e));
    } finally {
      setCheckingApp(false);
    }
  };

  const handleUpdateApp = async () => {
    if (busyApp) return;
    setErr(null);
    onSetBusyApp(true);
    try {
      await installAppUpdate();
    } catch (e) {
      setErr(String(e));
      onSetBusyApp(false);
    }
  };

  const handleCheckCamoufox = async () => {
    setErr(null);
    setNote(null);
    setCheckingCamoufox(true);
    try {
      const r = await checkCamoufoxUpdate();
      onSetCamoufoxRelease(r);
      setNote(
        r.updateAvailable
          ? `Доступна новая версия Camoufox ${r.tagName}`
          : `У вас установлена последняя версия Camoufox (${r.tagName})`
      );
    } catch (e) {
      setErr(String(e));
    } finally {
      setCheckingCamoufox(false);
    }
  };

  const handleUpdateCamoufox = async () => {
    if (busyCamoufox) return;
    setErr(null);
    onSetBusyCamoufox(true);
    try {
      const info = await installOrUpdateCamoufox();
      onSetCamoufoxRelease(info);
      await onRefreshEnv();
      setNote(`Camoufox обновлён до ${info.tagName}`);
    } catch (e) {
      setErr(String(e));
    } finally {
      onSetBusyCamoufox(false);
    }
  };

  const handleCheckZapret = async () => {
    setErr(null);
    setNote(null);
    setCheckingZapret(true);
    try {
      const r = await checkZapretUpdate();
      onSetZapretRelease(r);
      setNote(
        r.updateAvailable
          ? `Доступна новая версия Zapret ${r.tagName}`
          : `У вас установлена последняя версия Zapret (${r.tagName})`
      );
    } catch (e) {
      setErr(String(e));
    } finally {
      setCheckingZapret(false);
    }
  };

  const handleUpdateZapret = async () => {
    if (busyZapret) return;
    setErr(null);
    onSetBusyZapret(true);
    try {
      const info = await installOrUpdateZapret();
      onSetZapretRelease(info);
      await onRefreshEnv();
      setNote(`Zapret обновлён до ${info.tagName}`);
    } catch (e) {
      setErr(String(e));
    } finally {
      onSetBusyZapret(false);
    }
  };

  return (
    <div className="h-full flex flex-col p-6 overflow-hidden space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight">
            Обновления и журнал
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Автопроверка обновлений выполняется один раз при запуске браузера (без фоновой нагрузки)
          </p>
        </div>

        <button
          onClick={onOpenWizard}
          className="px-3.5 py-2 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition cursor-pointer flex items-center gap-1.5"
        >
          <Wand2 className="w-3.5 h-3.5 gx-accent-text" />
          Мастер настройки
        </button>
      </div>

      {/* 3 Component Update Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {/* Card 1: RocketOne Browser */}
        <div
          className={`p-4 rounded-xl bg-[#121418]/90 border space-y-2.5 ${
            appRelease?.updateAvailable ? "gx-accent-border" : "border-zinc-800"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-zinc-400">RocketOne Browser</span>
            {appRelease && (
              appRelease.updateAvailable ? (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full gx-accent-soft gx-accent-text border gx-accent-border">
                  Доступна v{appRelease.latestVersion}
                </span>
              ) : (
                <span className="text-[10px] text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  Актуально
                </span>
              )
            )}
          </div>
          <div className="text-base font-bold text-white">v{appVersion}</div>
          <div className="flex gap-2">
            <button
              onClick={handleCheckApp}
              disabled={checkingApp || busyApp}
              className="px-2.5 py-1.5 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer disabled:opacity-50 flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${checkingApp ? "animate-spin" : ""}`} />
              Проверить
            </button>
            <button
              onClick={handleUpdateApp}
              disabled={busyApp || (appRelease !== null && !appRelease.updateAvailable)}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] cursor-pointer disabled:opacity-40 flex items-center gap-1"
            >
              {busyApp ? <Loader2 className="w-3 h-3 animate-spin" /> : <Rocket className="w-3 h-3" />}
              {busyApp
                ? appDownloadPct >= 100
                  ? "Установка..."
                  : `${appDownloadPct}%`
                : "Обновить"}
            </button>
          </div>
        </div>

        {/* Card 2: Camoufox Engine */}
        <div
          className={`p-4 rounded-xl bg-[#121418]/90 border space-y-2.5 ${
            camoufoxRelease?.updateAvailable ? "gx-accent-border" : "border-zinc-800"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-zinc-400">Движок Camoufox</span>
            {camoufoxRelease && (
              camoufoxRelease.updateAvailable ? (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full gx-accent-soft gx-accent-text border gx-accent-border truncate max-w-[130px]">
                  Новая {camoufoxRelease.tagName}
                </span>
              ) : (
                <span className="text-[10px] text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  Актуально
                </span>
              )
            )}
          </div>
          <div className="text-base font-bold text-white truncate">
            {env.camoufoxInstalled ? env.camoufoxVersion ?? "Установлен" : "Не установлен"}
          </div>
          <div className="flex gap-2">
            <button
              onClick={handleCheckCamoufox}
              disabled={checkingCamoufox || busyCamoufox}
              className="px-2.5 py-1.5 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer disabled:opacity-50 flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${checkingCamoufox ? "animate-spin" : ""}`} />
              Проверить
            </button>
            <button
              onClick={handleUpdateCamoufox}
              disabled={
                busyCamoufox ||
                (env.camoufoxInstalled &&
                  camoufoxRelease !== null &&
                  !camoufoxRelease.updateAvailable)
              }
              className="px-3 py-1.5 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] cursor-pointer disabled:opacity-40 flex items-center gap-1.5"
            >
              {busyCamoufox ? <Loader2 className="w-3 h-3 animate-spin" /> : <CloudDownload className="w-3 h-3" />}
              {busyCamoufox
                ? `${camoufoxProgress?.percent ?? 1}% (${camoufoxProgress?.downloadedMb ?? 0} МБ)`
                : env.camoufoxInstalled
                  ? "Обновить"
                  : "Скачать"}
            </button>
          </div>
        </div>

        {/* Card 3: Zapret Core */}
        <div
          className={`p-4 rounded-xl bg-[#121418]/90 border space-y-2.5 ${
            zapretRelease?.updateAvailable ? "gx-accent-border" : "border-zinc-800"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-zinc-400">Ядро Zapret</span>
            {zapretRelease && (
              zapretRelease.updateAvailable ? (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full gx-accent-soft gx-accent-text border gx-accent-border">
                  Новая {zapretRelease.tagName}
                </span>
              ) : (
                <span className="text-[10px] text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  Актуально
                </span>
              )
            )}
          </div>
          <div className="text-base font-bold text-white">
            {env.zapretInstalled ? env.zapretVersion ?? "Установлен" : "Не установлен"}
          </div>
          <div className="flex gap-2">
            <button
              onClick={handleCheckZapret}
              disabled={checkingZapret || busyZapret}
              className="px-2.5 py-1.5 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer disabled:opacity-50 flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${checkingZapret ? "animate-spin" : ""}`} />
              Проверить
            </button>
            <button
              onClick={handleUpdateZapret}
              disabled={
                busyZapret ||
                (env.zapretInstalled &&
                  zapretRelease !== null &&
                  !zapretRelease.updateAvailable)
              }
              className="px-3 py-1.5 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] cursor-pointer disabled:opacity-40 flex items-center gap-1.5"
            >
              {busyZapret ? <Loader2 className="w-3 h-3 animate-spin" /> : <CloudDownload className="w-3 h-3" />}
              {busyZapret
                ? `${zapretPct}%`
                : env.zapretInstalled
                  ? "Обновить"
                  : "Скачать"}
            </button>
          </div>
        </div>
      </div>

      {note && (
        <div className="p-3 rounded-xl gx-accent-soft border gx-accent-border text-xs gx-accent-text">
          {note}
        </div>
      )}
      {err && (
        <div className="p-3 rounded-xl bg-red-950/60 border border-red-800/60 text-xs text-red-200">
          {err}
        </div>
      )}

      {/* Chrome-style Startup Boost toggle */}
      <div className="p-3.5 rounded-xl bg-[#111318] border border-zinc-800/80 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-white">
            Быстрый запуск (Startup Boost — как в Chrome)
          </div>
          <div className="text-[11px] text-zinc-400 mt-0.5">
            Тихий прогрев RocketOne в скрытых значках при входе в Windows — после этого браузер открывается по клику за доли секунды.
          </div>
        </div>
        <button
          type="button"
          onClick={() =>
            onChangeConfig({
              ...config,
              startupBoost: !config.startupBoost,
            })
          }
          className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer shrink-0 ${
            config.startupBoost
              ? "gx-accent-bg text-[#0b0c0e]"
              : "bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
          }`}
        >
          {config.startupBoost ? "Включён" : "Выключен"}
        </button>
      </div>

      {/* Logs console */}
      <div className="flex-1 flex flex-col min-h-0">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium text-zinc-400">Журнал событий</span>
          <button
            onClick={onClearLogs}
            className="text-xs text-zinc-400 hover:text-white cursor-pointer flex items-center gap-1"
          >
            <Trash2 className="w-3 h-3" />
            Очистить
          </button>
        </div>
        <div className="flex-1 bg-[#08090b] border border-zinc-800 rounded-xl p-3.5 overflow-y-auto font-mono text-xs space-y-1 select-text">
          {logs.length === 0 ? (
            <div className="text-zinc-500">Событий пока нет.</div>
          ) : (
            logs.map((l, i) => (
              <div key={i}>
                <span className="text-zinc-500 mr-2">[{l.timestamp}]</span>
                <span
                  className={
                    l.level === "error"
                      ? "text-red-400"
                      : l.level === "success"
                        ? "gx-accent-text"
                        : l.level === "warn"
                          ? "text-amber-300"
                          : "text-zinc-300"
                  }
                >
                  {l.message}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
