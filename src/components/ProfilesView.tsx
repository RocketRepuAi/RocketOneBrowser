import { useState } from "react";
import {
  Cpu,
  Dices,
  Globe,
  Monitor,
  Play,
  Plus,
  Shield,
  Square,
  Trash2,
  X,
} from "lucide-react";
import type { BrowserProfile, EnvironmentStatus } from "../types";

interface ProfilesViewProps {
  profiles: BrowserProfile[];
  runningIds: string[];
  env: EnvironmentStatus;
  onLaunch: (id: string) => Promise<void>;
  onStop: (id: string) => Promise<void>;
  onCreate: (input: {
    name: string;
    tag: string;
    tagColor: string;
    networkMode: string;
    customProxy: string;
    osPreset: string;
    notes: string;
  }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onRegenerateFingerprint: (id: string, osPreset: string) => Promise<void>;
  onOpenWizard: () => void;
}

const TAG_COLORS = [
  "#7a8f52",
  "#fa1e4e",
  "#3b82f6",
  "#a855f7",
  "#f59e0b",
  "#06b6d4",
  "#10b981",
];

export function ProfilesView({
  profiles,
  runningIds,
  env,
  onLaunch,
  onStop,
  onCreate,
  onDelete,
  onRegenerateFingerprint,
  onOpenWizard,
}: ProfilesViewProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Create form state
  const [name, setName] = useState("");
  const [tag, setTag] = useState("Личный");
  const [tagColor, setTagColor] = useState("#7a8f52");
  const [networkMode, setNetworkMode] = useState("zapretone");
  const [customProxy, setCustomProxy] = useState("");
  const [osPreset, setOsPreset] = useState("windows");
  const [notes, setNotes] = useState("");

  const handleLaunch = async (id: string) => {
    setError(null);
    setBusyId(id);
    try {
      await onLaunch(id);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyId(null);
    }
  };

  const handleStop = async (id: string) => {
    setError(null);
    setBusyId(id);
    try {
      await onStop(id);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await onCreate({
        name: name || `Профиль #${profiles.length + 1}`,
        tag,
        tagColor,
        networkMode,
        customProxy,
        osPreset,
        notes,
      });
      setName("");
      setCustomProxy("");
      setNotes("");
      setShowCreate(false);
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <div className="h-full flex flex-col p-6 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 mb-5">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight">
            Профили браузера
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Изолированные антидетект-сессии Camoufox с отдельными куками, отпечатками и маршрутом сети
          </p>
        </div>

        <button
          onClick={() => setShowCreate(true)}
          className="px-4 py-2 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 transition cursor-pointer flex items-center gap-1.5 gx-accent-glow"
        >
          <Plus className="w-4 h-4" />
          Новый профиль
        </button>
      </div>

      {/* Warning if Camoufox not installed */}
      {!env.camoufoxInstalled && (
        <div className="mb-4 p-4 rounded-xl bg-[#14171b]/90 border gx-accent-border flex items-center justify-between gap-4">
          <div className="text-xs text-zinc-300">
            Движок <b className="text-white">Camoufox</b> ещё не скачан. Запустите мастер настройки, чтобы установить его в один клик.
          </div>
          <button
            onClick={onOpenWizard}
            className="px-3.5 py-2 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 transition cursor-pointer shrink-0"
          >
            Установить Camoufox
          </button>
        </div>
      )}

      {error && (
        <div className="mb-4 p-3 rounded-xl bg-red-950/60 border border-red-800/60 text-xs text-red-200">
          {error}
        </div>
      )}

      {/* Active running profile tabs strip */}
      {runningIds.length > 0 && (
        <div className="mb-4 flex items-center gap-2 flex-wrap">
          <span className="text-[11px] uppercase tracking-wider text-zinc-500 mr-1">
            Активные:
          </span>
          {runningIds.map((rid) => {
            const p = profiles.find((x) => x.id === rid);
            if (!p) return null;
            return (
              <div
                key={rid}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#15181d] border gx-accent-border text-xs"
              >
                <span
                  className="w-2 h-2 rounded-full animate-pulse"
                  style={{ backgroundColor: p.tagColor }}
                />
                <span className="font-medium text-white">{p.name}</span>
                <button
                  onClick={() => handleStop(rid)}
                  className="text-zinc-400 hover:text-red-400 cursor-pointer ml-1"
                  title="Остановить профиль"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Profile cards grid */}
      <div className="flex-1 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-3.5 content-start pr-1">
        {profiles.map((p) => {
          const isRunning = runningIds.includes(p.id);
          const isBusy = busyId === p.id;
          const netText =
            p.networkMode === "zapretone"
              ? "ZapretOne"
              : p.networkMode === "custom"
                ? p.customProxy || "Свой прокси"
                : "Прямое подключение";

          return (
            <div
              key={p.id}
              className={`p-4 rounded-xl bg-[#121418]/90 border transition backdrop-blur-sm flex flex-col justify-between gap-3 ${
                isRunning
                  ? "gx-accent-border gx-accent-glow"
                  : "border-zinc-800/90 hover:border-zinc-700"
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-3 h-3 rounded-sm shrink-0"
                      style={{ backgroundColor: p.tagColor }}
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">
                        {p.name}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5">
                        <span
                          className="text-[10px] font-medium px-2 py-0.5 rounded-full"
                          style={{
                            backgroundColor: `${p.tagColor}22`,
                            color: p.tagColor,
                          }}
                        >
                          {p.tag}
                        </span>
                        <span className="text-[11px] text-zinc-500">
                          {p.createdAt}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() =>
                        onRegenerateFingerprint(p.id, p.fingerprint.osPreset)
                      }
                      disabled={isRunning}
                      className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer disabled:opacity-30"
                      title="Сгенерировать новый отпечаток (Canvas/WebGL/CPU)"
                    >
                      <Dices className="w-3.5 h-3.5" />
                    </button>
                    {profiles.length > 1 && (
                      <button
                        onClick={() => onDelete(p.id)}
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-zinc-800 transition cursor-pointer"
                        title="Удалить профиль"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Fingerprint telemetry */}
                <div className="mt-3 grid grid-cols-2 gap-1.5 text-[11px] text-zinc-400">
                  <div className="flex items-center gap-1.5 truncate">
                    <Monitor className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                    <span className="truncate">
                      {p.fingerprint.osPreset.toUpperCase()} • {p.fingerprint.screenWidth}×
                      {p.fingerprint.screenHeight}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 truncate">
                    <Cpu className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                    <span className="truncate">
                      {p.fingerprint.cpuCores} ядер • {p.fingerprint.webglVendor}
                    </span>
                  </div>
                  <div className="col-span-2 flex items-center gap-1.5 truncate">
                    {p.networkMode === "zapretone" ? (
                      <Shield className="w-3.5 h-3.5 gx-accent-text shrink-0" />
                    ) : (
                      <Globe className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                    )}
                    <span className="truncate text-zinc-300">{netText}</span>
                  </div>
                </div>
              </div>

              {/* Action row */}
              <div className="pt-2 border-t border-zinc-800/80 flex items-center justify-between">
                <span className="text-[11px] text-zinc-500 truncate max-w-[180px]">
                  {p.notes || "Готов к запуску"}
                </span>

                {isRunning ? (
                  <button
                    onClick={() => handleStop(p.id)}
                    disabled={isBusy}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-red-950/70 hover:bg-red-900/80 border border-red-800/60 text-red-200 transition cursor-pointer flex items-center gap-1.5"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    Стоп
                  </button>
                ) : (
                  <button
                    onClick={() => handleLaunch(p.id)}
                    disabled={isBusy || !env.camoufoxInstalled}
                    className="px-4 py-1.5 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 transition cursor-pointer disabled:opacity-40 flex items-center gap-1.5"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    {isBusy ? "Запуск..." : "Старт"}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Create Profile Modal */}
      {showCreate && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleCreateSubmit}
            className="w-full max-w-md bg-[#13161a] border gx-accent-border rounded-2xl p-5 shadow-2xl space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Новый антидетект-профиль</h3>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1">Название профиля</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Например: Работа / YouTube / Аккаунт #2"
                className="w-full bg-[#0c0e11] border border-zinc-800 focus:border-[var(--accent)] rounded-lg px-3 py-2 text-sm text-white outline-none"
                autoFocus
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Метка / тег</label>
                <input
                  type="text"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                  className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-1">Отпечаток ОС</label>
                <select
                  value={osPreset}
                  onChange={(e) => setOsPreset(e.target.value)}
                  className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white outline-none"
                >
                  <option value="windows">Windows 10/11</option>
                  <option value="macos">macOS (Apple Silicon)</option>
                  <option value="linux">Linux x86_64</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">Цвет метки</label>
              <div className="flex items-center gap-2">
                {TAG_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setTagColor(c)}
                    className={`w-6 h-6 rounded-md cursor-pointer transition ${
                      tagColor === c ? "ring-2 ring-white scale-110" : "opacity-75 hover:opacity-100"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1">Режим сети</label>
              <select
                value={networkMode}
                onChange={(e) => setNetworkMode(e.target.value)}
                className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white outline-none"
              >
                <option value="zapretone">Встроенный ZapretOne (бесплатный обход)</option>
                <option value="direct">Напрямую (обычный интернет)</option>
                <option value="custom">Свой прокси (HTTP / SOCKS5)</option>
              </select>
            </div>

            {networkMode === "custom" && (
              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Адрес прокси (socks5://user:pass@ip:port или http://ip:port)
                </label>
                <input
                  type="text"
                  value={customProxy}
                  onChange={(e) => setCustomProxy(e.target.value)}
                  placeholder="socks5://user:pass@123.45.67.89:1080"
                  className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none"
                />
              </div>
            )}

            <div>
              <label className="block text-xs text-zinc-400 mb-1">Заметка (необязательно)</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Короткое описание профиля"
                className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white outline-none"
              />
            </div>

            <div className="pt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 rounded-lg text-xs text-zinc-300 bg-zinc-800 hover:bg-zinc-700 cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 cursor-pointer"
              >
                Создать профиль
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
