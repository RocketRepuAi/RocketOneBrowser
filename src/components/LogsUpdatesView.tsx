import { useState } from "react";
import {
  CloudDownload,
  Loader2,
  RefreshCw,
  Rocket,
  Trash2,
  Wand2,
} from "lucide-react";
import {
  checkAppUpdate,
  installAppUpdate,
  installOrUpdateCamoufox,
  installOrUpdateZapret,
} from "../api";
import type {
  AppReleaseInfo,
  CamoufoxDownloadProgress,
  EnvironmentStatus,
  LogEntry,
} from "../types";

interface LogsUpdatesViewProps {
  env: EnvironmentStatus;
  appVersion: string;
  logs: LogEntry[];
  camoufoxProgress: CamoufoxDownloadProgress | null;
  zapretPct: number;
  appDownloadPct: number;
  onRefreshEnv: () => Promise<void>;
  onClearLogs: () => void;
  onOpenWizard: () => void;
}

export function LogsUpdatesView({
  env,
  appVersion,
  logs,
  camoufoxProgress,
  zapretPct,
  appDownloadPct,
  onRefreshEnv,
  onClearLogs,
  onOpenWizard,
}: LogsUpdatesViewProps) {
  const [busyApp, setBusyApp] = useState(false);
  const [busyCamoufox, setBusyCamoufox] = useState(false);
  const [busyZapret, setBusyZapret] = useState(false);
  const [appRel, setAppRel] = useState<AppReleaseInfo | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const handleCheckApp = async () => {
    setErr(null);
    setNote(null);
    try {
      const r = await checkAppUpdate();
      setAppRel(r);
      setNote(
        r.updateAvailable
          ? `Доступна новая версия RocketOne v${r.latestVersion}`
          : `У вас установлена последняя версия RocketOne v${r.currentVersion}`
      );
    } catch (e) {
      setErr(String(e));
    }
  };

  const handleUpdateApp = async () => {
    setErr(null);
    setBusyApp(true);
    try {
      await installAppUpdate();
    } catch (e) {
      setErr(String(e));
      setBusyApp(false);
    }
  };

  const handleUpdateCamoufox = async () => {
    setErr(null);
    setBusyCamoufox(true);
    try {
      const info = await installOrUpdateCamoufox();
      await onRefreshEnv();
      setNote(`Camoufox обновлён до ${info.tagName}`);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusyCamoufox(false);
    }
  };

  const handleUpdateZapret = async () => {
    setErr(null);
    setBusyZapret(true);
    try {
      const info = await installOrUpdateZapret();
      await onRefreshEnv();
      setNote(`Zapret обновлён до ${info.tagName}`);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusyZapret(false);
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
            Управление версиями RocketOne, Camoufox, Zapret и просмотр событий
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

      {/* 3 compact update cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="p-4 rounded-xl bg-[#121418]/90 border border-zinc-800 space-y-2.5">
          <div className="text-xs text-zinc-400">RocketOne Browser</div>
          <div className="text-base font-bold text-white">v{appVersion}</div>
          <div className="flex gap-2">
            <button
              onClick={handleCheckApp}
              className="px-2.5 py-1.5 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              Проверить
            </button>
            <button
              onClick={handleUpdateApp}
              disabled={busyApp || (appRel !== null && !appRel.updateAvailable)}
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

        <div className="p-4 rounded-xl bg-[#121418]/90 border border-zinc-800 space-y-2.5">
          <div className="text-xs text-zinc-400">Движок Camoufox</div>
          <div className="text-base font-bold text-white truncate">
            {env.camoufoxInstalled ? env.camoufoxVersion ?? "Установлен" : "Не установлен"}
          </div>
          <button
            onClick={handleUpdateCamoufox}
            disabled={busyCamoufox}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
          >
            {busyCamoufox ? <Loader2 className="w-3 h-3 animate-spin" /> : <CloudDownload className="w-3 h-3" />}
            {busyCamoufox
              ? `${camoufoxProgress?.percent ?? 1}% (${camoufoxProgress?.downloadedMb ?? 0} МБ)`
              : "Обновить / Скачать"}
          </button>
        </div>

        <div className="p-4 rounded-xl bg-[#121418]/90 border border-zinc-800 space-y-2.5">
          <div className="text-xs text-zinc-400">Ядро Zapret</div>
          <div className="text-base font-bold text-white">
            {env.zapretInstalled ? env.zapretVersion ?? "Установлен" : "Не установлен"}
          </div>
          <button
            onClick={handleUpdateZapret}
            disabled={busyZapret}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
          >
            {busyZapret ? <Loader2 className="w-3 h-3 animate-spin" /> : <CloudDownload className="w-3 h-3" />}
            {busyZapret ? `${zapretPct}%` : "Обновить / Скачать"}
          </button>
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
