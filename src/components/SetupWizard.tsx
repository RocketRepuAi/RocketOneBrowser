import { useState } from "react";
import {
  CheckCircle2,
  CloudDownload,
  Compass,
  Loader2,
  RefreshCw,
  Rocket,
  Shield,
  Wrench,
} from "lucide-react";
import {
  installCloudflare,
  installOrUpdateCamoufox,
  installOrUpdateZapret,
  updateConfig,
} from "../api";
import type {
  AppConfig,
  CamoufoxDownloadProgress,
  EnvironmentStatus,
} from "../types";

interface SetupWizardProps {
  env: EnvironmentStatus;
  config: AppConfig;
  camoufoxProgress: CamoufoxDownloadProgress | null;
  zapretPct: number;
  onRefresh: () => Promise<void>;
  onClose: () => void;
}

export function SetupWizard({
  env,
  config,
  camoufoxProgress,
  zapretPct,
  onRefresh,
  onClose,
}: SetupWizardProps) {
  const [busyCamoufox, setBusyCamoufox] = useState(false);
  const [busyZapret, setBusyZapret] = useState(false);
  const [busyCf, setBusyCf] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleInstallCamoufox = async () => {
    setError(null);
    setBusyCamoufox(true);
    try {
      await installOrUpdateCamoufox();
      await onRefresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyCamoufox(false);
    }
  };

  const handleInstallZapret = async () => {
    setError(null);
    setBusyZapret(true);
    try {
      await installOrUpdateZapret();
      await onRefresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyZapret(false);
    }
  };

  const handleInstallCf = async () => {
    setError(null);
    setBusyCf(true);
    try {
      await installCloudflare();
      await onRefresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyCf(false);
    }
  };

  const handleDone = async () => {
    await updateConfig({ ...config, onboardingCompleted: true });
    await onRefresh();
    onClose();
  };

  const allReady =
    env.camoufoxInstalled && env.zapretInstalled && env.cloudflareInstalled;

  return (
    <div className="h-full flex items-center justify-center p-6 overflow-y-auto">
      <div className="w-full max-w-xl bg-[#121417]/95 border gx-accent-border rounded-2xl p-6 shadow-2xl backdrop-blur-md">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 rounded-xl gx-accent-soft border gx-accent-border flex items-center justify-center">
            <Rocket className="w-5 h-5 gx-accent-text" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-white">
              Первичная настройка RocketOne
            </h1>
            <p className="text-xs text-zinc-400">
              Скачаем антидетект-движок Camoufox и подключим обход блокировок
            </p>
          </div>
        </div>

        <div className="mt-5 space-y-3">
          {/* 1. Camoufox */}
          <div className="p-4 rounded-xl bg-[#0d0f12] border border-zinc-800">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {env.camoufoxInstalled ? (
                  <CheckCircle2 className="w-5 h-5 gx-accent-text shrink-0" />
                ) : (
                  <Compass className="w-5 h-5 text-zinc-400 shrink-0" />
                )}
                <div>
                  <div className="text-sm font-medium text-white">
                    1. Движок браузера Camoufox (C++ антидетект)
                  </div>
                  <div className="text-xs text-zinc-400">
                    {env.camoufoxInstalled
                      ? `Установлен (${env.camoufoxVersion ?? "готов к запуску"})`
                      : "Официальная сборка Windows x64 с защитой отпечатков"}
                  </div>
                </div>
              </div>

              {!env.camoufoxInstalled && (
                <button
                  onClick={handleInstallCamoufox}
                  disabled={busyCamoufox}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5 shrink-0"
                >
                  {busyCamoufox ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CloudDownload className="w-3.5 h-3.5" />
                  )}
                  {busyCamoufox
                    ? `${camoufoxProgress?.percent ?? 1}%`
                    : "Скачать"}
                </button>
              )}
            </div>

            {busyCamoufox && camoufoxProgress && (
              <div className="mt-3 space-y-1.5">
                <div className="flex justify-between text-[11px] text-zinc-400">
                  <span>{camoufoxProgress.stage}</span>
                  <span>
                    {camoufoxProgress.downloadedMb} / {camoufoxProgress.totalMb} МБ
                  </span>
                </div>
                <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                  <div
                    className="h-full gx-accent-bg transition-all duration-300"
                    style={{ width: `${Math.max(camoufoxProgress.percent, 3)}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* 2. Zapret */}
          <div className="p-4 rounded-xl bg-[#0d0f12] border border-zinc-800">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {env.zapretInstalled ? (
                  <CheckCircle2 className="w-5 h-5 gx-accent-text shrink-0" />
                ) : (
                  <Shield className="w-5 h-5 text-zinc-400 shrink-0" />
                )}
                <div>
                  <div className="text-sm font-medium text-white">
                    2. Zapret (обход DPI)
                  </div>
                  <div className="text-xs text-zinc-400">
                    {env.zapretInstalled
                      ? `Установлен (${env.zapretVersion ?? "локально"}, стратегий: ${env.strategies.length})`
                      : "Скачает актуальный релиз flowseal/zapret-discord-youtube"}
                  </div>
                </div>
              </div>

              {!env.zapretInstalled && (
                <button
                  onClick={handleInstallZapret}
                  disabled={busyZapret}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5 shrink-0"
                >
                  {busyZapret ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CloudDownload className="w-3.5 h-3.5" />
                  )}
                  {busyZapret ? `${zapretPct}%` : "Скачать"}
                </button>
              )}
            </div>
          </div>

          {/* 3. Cloudflare One */}
          <div className="p-4 rounded-xl bg-[#0d0f12] border border-zinc-800">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {env.cloudflareInstalled ? (
                  <CheckCircle2 className="w-5 h-5 gx-accent-text shrink-0" />
                ) : (
                  <Wrench className="w-5 h-5 text-zinc-400 shrink-0" />
                )}
                <div>
                  <div className="text-sm font-medium text-white">
                    3. Cloudflare One Client (WARP)
                  </div>
                  <div className="text-xs text-zinc-400">
                    {env.cloudflareInstalled
                      ? "Найден в системе и готов к работе"
                      : "Установит официальный клиент Cloudflare"}
                  </div>
                </div>
              </div>

              {!env.cloudflareInstalled && (
                <button
                  onClick={handleInstallCf}
                  disabled={busyCf}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5 shrink-0"
                >
                  {busyCf ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CloudDownload className="w-3.5 h-3.5" />
                  )}
                  {busyCf ? "Установка..." : "Установить"}
                </button>
              )}
            </div>
          </div>
        </div>

        {error && (
          <div className="mt-3 p-3 rounded-lg bg-red-950/60 border border-red-800/60 text-xs text-red-200">
            {error}
          </div>
        )}

        <div className="mt-6 flex items-center justify-between">
          <button
            onClick={onRefresh}
            className="px-3 py-2 rounded-lg text-xs text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Проверить снова
          </button>

          <button
            onClick={handleDone}
            className={`px-5 py-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
              allReady
                ? "gx-accent-bg text-[#0b0c0e] hover:brightness-110"
                : "bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
            }`}
          >
            {allReady ? "Открыть RocketOne" : "Продолжить"}
          </button>
        </div>
      </div>
    </div>
  );
}
