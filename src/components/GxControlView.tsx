import { ArrowDown, ArrowUp, Cpu, HardDrive, Moon, Wifi } from "lucide-react";
import type { AppConfig, GxTelemetry } from "../types";

interface GxControlViewProps {
  config: AppConfig;
  telemetry: GxTelemetry;
  onChangeConfig: (next: AppConfig) => void;
}

const SPEED_OPTIONS = [
  { label: "1 МБ/с — 8 Мбит/с", value: 1 },
  { label: "2 МБ/с — 16 Мбит/с", value: 2 },
  { label: "5 МБ/с — 40 Мбит/с", value: 5 },
  { label: "10 МБ/с — 80 Мбит/с", value: 10 },
  { label: "25 МБ/с — 200 Мбит/с", value: 25 },
  { label: "50 МБ/с — 400 Мбит/с", value: 50 },
];

export function GxControlView({
  config,
  telemetry,
  onChangeConfig,
}: GxControlViewProps) {
  const patch = (partial: Partial<AppConfig>) =>
    onChangeConfig({ ...config, ...partial });

  // Circular RAM gauge math (matches Opera GX Control gauge)
  const maxRam = Math.max(config.ramLimitGb, 1);
  const ramRatio = Math.min(telemetry.ramUsedGb / maxRam, 1);
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const arcLength = circumference * 0.75; // 270 deg arc
  const dashOffset = arcLength * (1 - ramRatio);

  return (
    <div className="h-full flex flex-col p-6 overflow-y-auto">
      <div className="mb-5">
        <h2 className="text-xl font-bold text-white tracking-tight">GX Control</h2>
        <p className="text-xs text-zinc-400 mt-0.5">
          Реальное ограничение скорости сети, оперативной памяти (RAM) и нагрузки на процессор (CPU) для окон браузера
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Network Limiter Card */}
        <div className="p-5 rounded-2xl bg-[#121418]/90 border border-zinc-800 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Wifi className="w-4 h-4 gx-accent-text" />
              <span className="text-sm font-semibold text-white">Network Limiter</span>
            </div>
            <GxToggle
              checked={config.netLimitEnabled}
              onChange={(v) => patch({ netLimitEnabled: v })}
            />
          </div>

          <p className="text-xs text-zinc-400">
            Ограничивает скорость загрузки и отдачи для всех профилей RocketOne в реальном времени (без перезапуска вкладок).
          </p>

          <select
            value={config.netLimitMbps}
            disabled={!config.netLimitEnabled}
            onChange={(e) => patch({ netLimitMbps: Number(e.target.value) })}
            className="w-full bg-[#0b0d10] border border-zinc-800 focus:border-[var(--accent)] rounded-xl px-3.5 py-2.5 text-sm text-white outline-none disabled:opacity-45"
          >
            {SPEED_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <div className="p-3 rounded-xl bg-[#0c0e11] border border-zinc-800/80 flex items-center gap-3">
              <div className="w-8 h-8 rounded-full border gx-accent-border flex items-center justify-center">
                <ArrowUp className="w-4 h-4 gx-accent-text" />
              </div>
              <div>
                <div className="text-[11px] text-zinc-400">Отдача</div>
                <div className="text-sm font-mono font-semibold text-white">
                  {telemetry.uploadMbps.toFixed(2)} МБ/с
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#0c0e11] border border-zinc-800/80 flex items-center gap-3">
              <div className="w-8 h-8 rounded-full border gx-accent-border flex items-center justify-center">
                <ArrowDown className="w-4 h-4 gx-accent-text" />
              </div>
              <div>
                <div className="text-[11px] text-zinc-400">Загрузка</div>
                <div className="text-sm font-mono font-semibold text-white">
                  {telemetry.downloadMbps.toFixed(2)} МБ/с
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* RAM Limiter Card with Opera GX circular gauge */}
        <div className="p-5 rounded-2xl bg-[#121418]/90 border border-zinc-800 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <HardDrive className="w-4 h-4 gx-accent-text" />
              <span className="text-sm font-semibold text-white">RAM Limiter</span>
            </div>
            <GxToggle
              checked={config.ramLimitEnabled}
              onChange={(v) => patch({ ramLimitEnabled: v })}
            />
          </div>

          <div className="flex flex-col items-center py-1">
            <div className="relative w-36 h-36 flex items-center justify-center">
              <svg viewBox="0 0 140 140" className="w-36 h-36 -rotate-[225deg]">
                <circle
                  cx="70"
                  cy="70"
                  r={radius}
                  fill="none"
                  stroke="#1f2329"
                  strokeWidth="10"
                  strokeDasharray={`${arcLength} ${circumference}`}
                  strokeLinecap="round"
                />
                <circle
                  cx="70"
                  cy="70"
                  r={radius}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="10"
                  strokeDasharray={`${arcLength} ${circumference}`}
                  strokeDashoffset={dashOffset}
                  strokeLinecap="round"
                  className="transition-all duration-500"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-[10px] uppercase tracking-widest text-zinc-400">
                  RAM
                </span>
                <span className="text-2xl font-bold text-white font-mono">
                  {telemetry.ramUsedGb.toFixed(2)}
                </span>
                <span className="text-[11px] text-zinc-400">
                  ГБ / {config.ramLimitGb.toFixed(0)} ГБ
                </span>
              </div>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <span className="text-zinc-400">Лимит памяти (ГБ)</span>
              <span className="font-mono text-white">{config.ramLimitGb} ГБ</span>
            </div>
            <input
              type="range"
              min={1}
              max={Math.max(16, Math.round(telemetry.totalSystemRamGb || 32))}
              step={1}
              value={config.ramLimitGb}
              disabled={!config.ramLimitEnabled}
              onChange={(e) => patch({ ramLimitGb: Number(e.target.value) })}
              className="w-full accent-[var(--accent)] cursor-pointer disabled:opacity-40"
            />
          </div>

          <div className="flex items-center justify-between pt-1 border-t border-zinc-800/80">
            <div>
              <div className="text-xs font-medium text-zinc-200">Жёсткий лимит (Hard Limit)</div>
              <div className="text-[11px] text-zinc-500">
                Применяется через Windows Job Object при запуске профиля
              </div>
            </div>
            <GxToggle
              checked={config.ramHardLimit}
              disabled={!config.ramLimitEnabled}
              onChange={(v) => patch({ ramHardLimit: v })}
            />
          </div>
        </div>

        {/* CPU Limiter Card */}
        <div className="p-5 rounded-2xl bg-[#121418]/90 border border-zinc-800 space-y-3 lg:col-span-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Cpu className="w-4 h-4 gx-accent-text" />
              <span className="text-sm font-semibold text-white">CPU Limiter</span>
              <span className="text-xs font-mono text-zinc-400 ml-2">
                Сейчас: {telemetry.cpuUsagePercent.toFixed(1)}%
              </span>
            </div>
            <GxToggle
              checked={config.cpuLimitEnabled}
              onChange={(v) => patch({ cpuLimitEnabled: v })}
            />
          </div>

          <div className="flex items-center gap-4">
            <input
              type="range"
              min={15}
              max={100}
              step={5}
              value={config.cpuLimitPercent}
              disabled={!config.cpuLimitEnabled}
              onChange={(e) => patch({ cpuLimitPercent: Number(e.target.value) })}
              className="flex-1 accent-[var(--accent)] cursor-pointer disabled:opacity-40"
            />
            <span className="text-sm font-mono font-semibold text-white w-14 text-right">
              {config.cpuLimitPercent}%
            </span>
          </div>
          <p className="text-[11px] text-zinc-500">
            Ограничение CPU применяется к новым запускаемым окнам Camoufox на уровне ядра Windows.
          </p>
        </div>

        {/* Auto-Sleep Hibernation Card */}
        <div className="p-5 rounded-2xl bg-[#121418]/90 border border-zinc-800 space-y-3 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Moon className="w-4 h-4 gx-accent-text" />
              <div>
                <div className="text-sm font-semibold text-white">
                  Автоусыпление фоновых профилей (Auto-Sleep)
                </div>
                <div className="text-[11px] text-zinc-400">
                  Выгружает неактивные профили из ОЗУ (экономия 300–600 МБ на профиль) с сохранением всех вкладок
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {[
                { label: "Выкл", value: 0 },
                { label: "10 мин", value: 10 },
                { label: "20 мин", value: 20 },
                { label: "30 мин", value: 30 },
                { label: "60 мин", value: 60 },
              ].map((opt) => {
                const current = config.profileSleepMinutes ?? 20;
                const active = current === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => patch({ profileSleepMinutes: opt.value })}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                      active
                        ? "gx-accent-bg text-[#0b0c0e] font-semibold"
                        : "bg-zinc-800/90 text-zinc-300 hover:bg-zinc-700"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function GxToggle({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`w-10 h-5 rounded-full p-0.5 transition-colors cursor-pointer disabled:opacity-40 ${
        checked ? "gx-accent-bg" : "bg-zinc-700"
      }`}
    >
      <div
        className={`w-4 h-4 rounded-full bg-white transition-transform ${
          checked ? "translate-x-5" : "translate-x-0"
        }`}
      />
    </button>
  );
}
