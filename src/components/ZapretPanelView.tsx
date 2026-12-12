import { Activity, Loader2, Shield, ShieldCheck, ShieldOff, Sparkles } from "lucide-react";
import type {
  AppConfig,
  EnvironmentStatus,
  ProbeProgressPayload,
  ZapretStatusSnapshot,
} from "../types";

interface ZapretPanelViewProps {
  status: ZapretStatusSnapshot;
  env: EnvironmentStatus;
  config: AppConfig;
  probeProgress: ProbeProgressPayload | null;
  onConnect: () => void;
  onDisconnect: () => void;
  onAutoProbe: () => void;
  onCancelProbe: () => void;
  onChangeConfig: (next: AppConfig) => void;
  onOpenWizard: () => void;
}

export function ZapretPanelView({
  status,
  env,
  config,
  probeProgress,
  onConnect,
  onDisconnect,
  onAutoProbe,
  onCancelProbe,
  onChangeConfig,
  onOpenWizard,
}: ZapretPanelViewProps) {
  const isConnected = status.phase === "connected";
  const isProbing = status.phase === "probing";
  const isBusy =
    status.phase === "startingZapret" ||
    status.phase === "connectingCloudflare" ||
    status.phase === "disconnecting";

  const missing = !env.zapretInstalled || !env.cloudflareInstalled;

  const statusText: Record<ZapretStatusSnapshot["phase"], string> = {
    disconnected: "Отключено",
    startingZapret: "Запуск Zapret...",
    connectingCloudflare: "Подключение Cloudflare...",
    probing: "Подбор лучшей стратегии...",
    connected: "Обход активен",
    disconnecting: "Отключение...",
    error: "Ошибка подключения",
  };

  return (
    <div className="h-full flex flex-col p-6 overflow-y-auto">
      <div className="mb-5">
        <h2 className="text-xl font-bold text-white tracking-tight">
          ZapretOne — встроенный обход
        </h2>
        <p className="text-xs text-zinc-400 mt-0.5">
          Связка zapret-discord-youtube + Cloudflare One Client для всех профилей с режимом ZapretOne
        </p>
      </div>

      <div className="max-w-lg w-full p-6 rounded-2xl bg-[#121418]/90 border gx-accent-border space-y-5">
        {/* Status Hero */}
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center border ${
                isConnected
                  ? "gx-accent-soft gx-accent-border gx-accent-glow"
                  : "bg-zinc-900 border-zinc-800"
              }`}
            >
              {isConnected ? (
                <ShieldCheck className="w-6 h-6 gx-accent-text" />
              ) : isBusy || isProbing ? (
                <Loader2 className="w-6 h-6 gx-accent-text animate-spin" />
              ) : (
                <ShieldOff className="w-6 h-6 text-zinc-500" />
              )}
            </div>
            <div>
              <div className="text-base font-bold text-white">
                {statusText[status.phase]}
              </div>
              <div className="text-xs text-zinc-400">
                {status.phase === "error"
                  ? status.errorMessage
                  : isConnected
                    ? `Стратегия: ${status.activeStrategy ?? "—"}`
                    : "Включите, чтобы открыть доступ ко всем сайтам"}
              </div>
            </div>
          </div>

          {missing ? (
            <button
              onClick={onOpenWizard}
              className="px-4 py-2 rounded-xl text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 cursor-pointer"
            >
              Установить
            </button>
          ) : isProbing ? (
            <button
              onClick={onCancelProbe}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 text-white cursor-pointer"
            >
              Отмена
            </button>
          ) : isConnected ? (
            <button
              onClick={onDisconnect}
              className="px-5 py-2 rounded-xl text-xs font-semibold bg-zinc-800 hover:bg-red-950/70 border border-zinc-700 text-white cursor-pointer"
            >
              Выключить
            </button>
          ) : (
            <button
              onClick={onConnect}
              disabled={isBusy}
              className="px-5 py-2 rounded-xl text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 transition cursor-pointer disabled:opacity-50"
            >
              Включить
            </button>
          )}
        </div>

        {/* Probe progress */}
        {isProbing && probeProgress && (
          <div className="p-3 rounded-xl bg-[#0c0e11] border border-zinc-800 space-y-1.5">
            <div className="flex justify-between text-xs">
              <span className="gx-accent-text">
                Проверка: {probeProgress.currentStrategy}
              </span>
              <span className="text-zinc-400">
                {probeProgress.currentIndex}/{probeProgress.total}
              </span>
            </div>
            <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
              <div
                className="h-full gx-accent-bg transition-all"
                style={{
                  width: `${Math.round(
                    (probeProgress.currentIndex / Math.max(probeProgress.total, 1)) * 100
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Strategy & Mode */}
        {!missing && (
          <div className="space-y-3 pt-2 border-t border-zinc-800/80">
            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#0b0d10] border border-zinc-800 cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-white">
                  Только внутри браузера (как расширение)
                </div>
                <div className="text-[11px] text-zinc-400 mt-0.5">
                  Трафик RocketOne идёт через локальный WARP SOCKS5 (127.0.0.1:40000) — игры и остальные приложения ПК не затрагиваются
                </div>
              </div>
              <input
                type="checkbox"
                checked={config.browserOnlyZapret ?? true}
                disabled={isBusy || isProbing}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    browserOnlyZapret: e.target.checked,
                    cloudflareMode: e.target.checked ? "proxy" : "warp",
                  })
                }
                className="w-4 h-4 accent-[var(--accent)] cursor-pointer shrink-0"
              />
            </label>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs text-zinc-400">Стратегия Zapret</label>
                <button
                  onClick={onAutoProbe}
                  disabled={isBusy || isProbing}
                  className="text-xs gx-accent-text hover:brightness-125 cursor-pointer flex items-center gap-1 disabled:opacity-40"
                >
                  <Sparkles className="w-3 h-3" />
                  Автоподбор
                </button>
              </div>
              <select
                value={config.selectedStrategy ?? env.strategies[0] ?? ""}
                disabled={isBusy || isProbing}
                onChange={(e) =>
                  onChangeConfig({ ...config, selectedStrategy: e.target.value })
                }
                className="w-full bg-[#0b0d10] border border-zinc-800 rounded-xl px-3 py-2 text-sm text-white outline-none"
              >
                {env.strategies.map((s) => (
                  <option key={s} value={s}>
                    {s.replace(/\.bat$/i, "")}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">
                Режим Cloudflare One Client
              </label>
              <select
                value={config.cloudflareMode}
                disabled={isBusy || isProbing}
                onChange={(e) =>
                  onChangeConfig({ ...config, cloudflareMode: e.target.value })
                }
                className="w-full bg-[#0b0d10] border border-zinc-800 rounded-xl px-3 py-2 text-sm text-white outline-none"
              >
                <option value="warp">Трафик и DNS (вся система — warp)</option>
                <option value="proxy">Только для браузера (SOCKS5 прокси — proxy)</option>
                <option value="warp+doh">WARP + DoH</option>
              </select>
              <p className="text-[11px] text-zinc-500 mt-1">
                В режиме «Только для браузера» обход работает внутри RocketOne, не меняя IP и пинг в играх.
              </p>
            </div>
          </div>
        )}

        {isConnected && status.latencyMs !== null && (
          <div className="flex items-center gap-2 text-xs text-zinc-300 pt-1">
            <Shield className="w-3.5 h-3.5 gx-accent-text" />
            <span>Режим: {config.cloudflareMode.toUpperCase()}</span>
            <span className="text-zinc-600">•</span>
            <Activity className="w-3.5 h-3.5 gx-accent-text" />
            <span>{status.latencyMs} мс</span>
          </div>
        )}
      </div>
    </div>
  );
}
