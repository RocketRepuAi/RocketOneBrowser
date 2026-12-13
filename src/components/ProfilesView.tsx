import { useMemo, useState } from "react";
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  Clock,
  Cookie,
  Copy,
  Cpu,
  Dices,
  Globe,
  History,
  Loader2,
  Monitor,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Shield,
  Square,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import type {
  BrowserProfile,
  DeletedProfileEntry,
  EnvironmentStatus,
  ProxyCheckResult,
} from "../types";
import {
  checkProxyGeo,
  exportProfileCookies,
  importChromeBookmarks,
  importProfileCookies,
} from "../api";

interface ProfilesViewProps {
  profiles: BrowserProfile[];
  deletedProfiles: DeletedProfileEntry[];
  runningIds: string[];
  openTabIds: string[];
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
    timezone: string;
    language: string;
    notes: string;
  }) => Promise<void>;
  onUpdate: (profile: BrowserProfile) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onRestore: (id: string) => Promise<void>;
  onPurgeDeleted: (id: string) => Promise<void>;
  onRegenerateFingerprint: (id: string, osPreset: string) => Promise<void>;
  onOpenWizard: () => void;
}

type ConfirmAction =
  | { kind: "regen"; profile: BrowserProfile; isRunning: boolean }
  | { kind: "delete"; profile: BrowserProfile }
  | { kind: "purge"; entry: DeletedProfileEntry };

const TAG_COLORS = [
  "#7a8f52",
  "#fa1e4e",
  "#3b82f6",
  "#a855f7",
  "#f59e0b",
  "#06b6d4",
  "#10b981",
];

interface ComboOption {
  value: string;
  label: string;
  search: string;
}

function buildAllTimezones(): ComboOption[] {
  let zones: string[] = [];
  try {
    const fn = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] })
      .supportedValuesOf;
    if (typeof fn === "function") {
      zones = fn("timeZone");
    }
  } catch {}
  if (zones.length === 0) {
    zones = [
      "Pacific/Honolulu",
      "America/Anchorage",
      "America/Los_Angeles",
      "America/Denver",
      "America/Chicago",
      "America/New_York",
      "America/Halifax",
      "America/Sao_Paulo",
      "Atlantic/South_Georgia",
      "Atlantic/Azores",
      "Europe/London",
      "Europe/Berlin",
      "Europe/Kyiv",
      "Europe/Moscow",
      "Asia/Dubai",
      "Asia/Almaty",
      "Asia/Bangkok",
      "Asia/Singapore",
      "Asia/Tokyo",
      "Australia/Sydney",
      "Pacific/Auckland",
    ];
  }
  const now = new Date();
  const list: Array<ComboOption & { offsetMin: number }> = [];
  for (const tz of zones) {
    let utcLabel = "UTC+0";
    let offsetMin = 0;
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        timeZoneName: "shortOffset",
      }).formatToParts(now);
      const raw =
        parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT";
      const m = raw.match(/GMT([+-])(\d+)(?::(\d+))?/);
      if (m) {
        const sign = m[1] === "-" ? -1 : 1;
        const hrs = parseInt(m[2], 10);
        const mins = m[3] ? parseInt(m[3], 10) : 0;
        offsetMin = sign * (hrs * 60 + mins);
        utcLabel =
          mins > 0
            ? `UTC${m[1]}${hrs}:${String(mins).padStart(2, "0")}`
            : `UTC${m[1]}${hrs}`;
      }
    } catch {}
    const label = `${tz} (${utcLabel})`;
    list.push({
      value: tz,
      label,
      search: `${tz} ${utcLabel} ${utcLabel.replace("UTC", "")}`.toLowerCase(),
      offsetMin,
    });
  }
  list.sort((a, b) => a.offsetMin - b.offsetMin || a.value.localeCompare(b.value));
  return list;
}

const LANGUAGE_OPTIONS: ComboOption[] = [
  ["ru-RU", "Русский (Россия)"],
  ["en-US", "English (United States)"],
  ["en-GB", "English (United Kingdom)"],
  ["en-CA", "English (Canada)"],
  ["en-AU", "English (Australia)"],
  ["de-DE", "Deutsch (Deutschland)"],
  ["de-AT", "Deutsch (Österreich)"],
  ["de-CH", "Deutsch (Schweiz)"],
  ["fr-FR", "Français (France)"],
  ["fr-CA", "Français (Canada)"],
  ["es-ES", "Español (España)"],
  ["es-MX", "Español (México)"],
  ["es-AR", "Español (Argentina)"],
  ["pt-BR", "Português (Brasil)"],
  ["pt-PT", "Português (Portugal)"],
  ["it-IT", "Italiano (Italia)"],
  ["nl-NL", "Nederlands (Nederland)"],
  ["pl-PL", "Polski (Polska)"],
  ["cs-CZ", "Čeština (Česko)"],
  ["sk-SK", "Slovenčina (Slovensko)"],
  ["hu-HU", "Magyar (Magyarország)"],
  ["ro-RO", "Română (România)"],
  ["bg-BG", "Български (България)"],
  ["el-GR", "Ελληνικά (Ελλάδα)"],
  ["tr-TR", "Türkçe (Türkiye)"],
  ["uk-UA", "Українська (Україна)"],
  ["be-BY", "Беларуская (Беларусь)"],
  ["kk-KZ", "Қазақша (Қазақстан)"],
  ["uz-UZ", "Oʻzbek (Oʻzbekiston)"],
  ["ka-GE", "ქართული (საქართველო)"],
  ["hy-AM", "Հայերեն (Հայաստան)"],
  ["az-AZ", "Azərbaycan (Azərbaycan)"],
  ["he-IL", "עברית (ישראל)"],
  ["ar-AE", "العربية (الإمارات)"],
  ["ar-SA", "العربية (السعودية)"],
  ["hi-IN", "हिन्दी (भारत)"],
  ["th-TH", "ไทย (ประเทศไทย)"],
  ["vi-VN", "Tiếng Việt (Việt Nam)"],
  ["id-ID", "Bahasa Indonesia"],
  ["ms-MY", "Bahasa Melayu"],
  ["zh-CN", "中文 (简体, 中国)"],
  ["zh-TW", "中文 (繁體, 台灣)"],
  ["zh-HK", "中文 (香港)"],
  ["ja-JP", "日本語 (日本)"],
  ["ko-KR", "한국어 (대한민국)"],
  ["sv-SE", "Svenska (Sverige)"],
  ["nb-NO", "Norsk (Norge)"],
  ["da-DK", "Dansk (Danmark)"],
  ["fi-FI", "Suomi (Suomi)"],
  ["et-EE", "Eesti (Eesti)"],
  ["lv-LV", "Latviešu (Latvija)"],
  ["lt-LT", "Lietuvių (Lietuva)"],
  ["sr-RS", "Српски (Србија)"],
  ["hr-HR", "Hrvatski (Hrvatska)"],
  ["sl-SI", "Slovenščina (Slovenija)"],
].map(([value, name]) => ({
  value,
  label: `${value} — ${name}`,
  search: `${value} ${name}`.toLowerCase(),
}));

function SearchableCombobox({
  label,
  value,
  onChange,
  options,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (val: string) => void;
  options: ComboOption[];
  placeholder: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = (open ? query : "").trim().toLowerCase();
    if (!q) return options.slice(0, 60);
    return options.filter((o) => o.search.includes(q)).slice(0, 60);
  }, [options, query, open]);

  return (
    <div className="relative min-w-0">
      <label className="block text-xs text-zinc-400 mb-1 truncate" title={label}>
        {label}
      </label>
      <input
        type="text"
        value={open ? query : value}
        onFocus={() => {
          setQuery(value);
          setOpen(true);
        }}
        onBlur={() => {
          setTimeout(() => setOpen(false), 140);
        }}
        onChange={(e) => {
          const next = e.target.value;
          setQuery(next);
          onChange(next);
          if (!open) setOpen(true);
        }}
        placeholder={placeholder}
        className="w-full bg-[#0c0e11] border border-zinc-800 focus:border-[var(--accent)] rounded-lg px-3 py-2 text-sm text-white outline-none"
      />
      {open && (
        <div className="absolute left-0 right-0 top-full mt-1 max-h-52 overflow-y-auto rounded-xl bg-[#111419] border border-zinc-700 shadow-2xl z-50 py-1">
          {filtered.length === 0 ? (
            <div className="px-3 py-2 text-[11px] text-zinc-400">
              Будет сохранено ваше значение:{" "}
              <span className="text-white font-mono">{query || "—"}</span>
            </div>
          ) : (
            filtered.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(opt.value);
                  setQuery(opt.value);
                  setOpen(false);
                }}
                className={`w-full text-left px-3 py-1.5 text-[11px] truncate transition cursor-pointer ${
                  opt.value === value
                    ? "gx-accent-soft gx-accent-text font-semibold"
                    : "text-zinc-200 hover:bg-zinc-800"
                }`}
              >
                {opt.label}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function ProfilesView({
  profiles,
  deletedProfiles,
  runningIds,
  openTabIds,
  env,
  onLaunch,
  onStop,
  onCreate,
  onUpdate,
  onDelete,
  onRestore,
  onPurgeDeleted,
  onRegenerateFingerprint,
  onOpenWizard,
}: ProfilesViewProps) {
  const [subTab, setSubTab] = useState<"active" | "history">("active");
  const timezoneOptions = useMemo(() => buildAllTimezones(), []);
  const [showCreate, setShowCreate] = useState(false);
  const [editingProfile, setEditingProfile] = useState<BrowserProfile | null>(
    null
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);

  // Proxy Geo-Check state (shared between Create & Edit modals)
  const [proxyChecking, setProxyChecking] = useState(false);
  const [proxyResult, setProxyResult] = useState<ProxyCheckResult | null>(null);

  // Cookies Import/Export modal state
  const [cookieProfile, setCookieProfile] = useState<BrowserProfile | null>(null);
  const [cookieText, setCookieText] = useState("");
  const [cookieBusy, setCookieBusy] = useState(false);
  const [cookieNotice, setCookieNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Create form state
  const [name, setName] = useState("");
  const [tag, setTag] = useState("Личный");
  const [tagColor, setTagColor] = useState("#7a8f52");
  const [networkMode, setNetworkMode] = useState("zapretone");
  const [customProxy, setCustomProxy] = useState("");
  const [osPreset, setOsPreset] = useState("windows");
  const [timezone, setTimezone] = useState("Europe/Moscow");
  const [language, setLanguage] = useState("ru-RU");
  const [notes, setNotes] = useState("");

  const handleCheckProxy = async (proxyUrl: string) => {
    setProxyChecking(true);
    setProxyResult(null);
    try {
      const res = await checkProxyGeo(proxyUrl);
      setProxyResult(res);
    } catch (e) {
      setProxyResult({
        ok: false,
        ip: null,
        country: null,
        countryCode: null,
        city: null,
        timezone: null,
        language: null,
        latencyMs: null,
        error: String(e),
      });
    } finally {
      setProxyChecking(false);
    }
  };

  const handleImportChrome = async () => {
    setError(null);
    setNotice(null);
    try {
      const msg = await importChromeBookmarks();
      setNotice(msg);
    } catch (e) {
      setError(String(e));
    }
  };

  const openCookiesModal = (p: BrowserProfile) => {
    setCookieProfile(p);
    setCookieText("");
    setCookieNotice(null);
  };

  const handleExportCookies = async () => {
    if (!cookieProfile) return;
    setCookieBusy(true);
    setCookieNotice(null);
    try {
      const json = await exportProfileCookies(cookieProfile.id);
      setCookieText(json);
      setCookieNotice({ kind: "ok", text: "Куки загружены — можно скопировать в буфер." });
    } catch (e) {
      setCookieNotice({ kind: "err", text: String(e) });
    } finally {
      setCookieBusy(false);
    }
  };

  const handleImportCookies = async () => {
    if (!cookieProfile) return;
    setCookieBusy(true);
    setCookieNotice(null);
    try {
      const count = await importProfileCookies(cookieProfile.id, cookieText);
      setCookieNotice({
        kind: "ok",
        text: `Подготовлено ${count} кук — они автоматически применятся при открытии профиля!`,
      });
    } catch (e) {
      setCookieNotice({ kind: "err", text: String(e) });
    } finally {
      setCookieBusy(false);
    }
  };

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

  const handleRegenClick = (p: BrowserProfile) => {
    const isRunning = runningIds.includes(p.id);
    const hasOpenWindows = isRunning || openTabIds.includes(p.id);
    if (hasOpenWindows) {
      setConfirmAction({ kind: "regen", profile: p, isRunning });
    } else {
      onRegenerateFingerprint(p.id, p.fingerprint.osPreset).catch((e) =>
        setError(String(e))
      );
    }
  };

  const executeConfirmedAction = async () => {
    if (!confirmAction) return;
    const act = confirmAction;
    setConfirmAction(null);
    setError(null);
    try {
      if (act.kind === "regen") {
        setBusyId(act.profile.id);
        if (act.isRunning) {
          await onStop(act.profile.id);
        }
        await onRegenerateFingerprint(
          act.profile.id,
          act.profile.fingerprint.osPreset
        );
      } else if (act.kind === "delete") {
        setBusyId(act.profile.id);
        await onDelete(act.profile.id);
      } else if (act.kind === "purge") {
        setBusyId(act.entry.profile.id);
        await onPurgeDeleted(act.entry.profile.id);
      }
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
        timezone,
        language,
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

        <div className="flex items-center gap-2.5 shrink-0">
          {/* Active vs History Sub-tabs */}
          <div className="flex items-center p-1 rounded-lg bg-[#121418] border border-zinc-800 text-xs">
            <button
              type="button"
              onClick={() => setSubTab("active")}
              className={`px-3 py-1 rounded-md font-medium transition cursor-pointer ${
                subTab === "active"
                  ? "gx-accent-soft text-white border gx-accent-border"
                  : "text-zinc-400 hover:text-zinc-200 border border-transparent"
              }`}
            >
              Профили ({profiles.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab("history")}
              className={`px-3 py-1 rounded-md font-medium transition cursor-pointer flex items-center gap-1.5 ${
                subTab === "history"
                  ? "gx-accent-soft text-white border gx-accent-border"
                  : "text-zinc-400 hover:text-zinc-200 border border-transparent"
              }`}
            >
              <History className="w-3.5 h-3.5" />
              История ({deletedProfiles.length})
            </button>
          </div>

          <button
            type="button"
            onClick={handleImportChrome}
            className="px-3 py-2 rounded-lg text-xs font-medium bg-[#121418] hover:bg-zinc-800 border border-zinc-800 text-zinc-200 transition cursor-pointer flex items-center gap-1.5"
            title="Импортировать закладки из Google Chrome / Edge / Brave на новую вкладку"
          >
            <BookmarkPlus className="w-3.5 h-3.5 gx-accent-text" />
            Из Chrome
          </button>

          <button
            onClick={() => {
              setProxyResult(null);
              setShowCreate(true);
            }}
            className="px-4 py-2 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 transition cursor-pointer flex items-center gap-1.5 gx-accent-glow"
          >
            <Plus className="w-4 h-4" />
            Новый профиль
          </button>
        </div>
      </div>

      {notice && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-emerald-950/40 border border-emerald-800/50 text-xs text-emerald-300 flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-emerald-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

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

      {subTab === "history" ? (
        <div className="flex-1 overflow-y-auto pr-1">
          {deletedProfiles.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-zinc-500 gap-2 border border-dashed border-zinc-800/80 rounded-xl">
              <History className="w-7 h-7 opacity-50" />
              <div className="text-xs font-medium text-zinc-400">
                История удалённых профилей пуста
              </div>
              <div className="text-[11px] text-zinc-500">
                Удалённые профили будут храниться здесь с сохранением куков и вкладок
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 content-start">
              {deletedProfiles.map((entry) => {
                const p = entry.profile;
                const isBusy = busyId === p.id;
                return (
                  <div
                    key={p.id}
                    className="p-4 rounded-xl bg-[#121418]/80 border border-zinc-800/80 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-3 h-3 rounded-sm shrink-0 opacity-75"
                            style={{ backgroundColor: p.tagColor }}
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-zinc-200 truncate">
                              {p.name}
                            </div>
                            <div className="text-[11px] text-zinc-500 mt-0.5">
                              Удалён: {entry.deletedAt}
                            </div>
                          </div>
                        </div>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-400 shrink-0">
                          {p.fingerprint.osPreset.toUpperCase()}
                        </span>
                      </div>

                      <div className="mt-2.5 text-[11px] text-zinc-500 truncate">
                        {p.fingerprint.screenWidth}×{p.fingerprint.screenHeight} •{" "}
                        {p.fingerprint.cpuCores} ядер • {p.fingerprint.webglVendor}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-zinc-800/80 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmAction({ kind: "purge", entry })}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-400 hover:text-red-400 hover:bg-red-950/40 transition cursor-pointer flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Удалить навсегда
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyId(p.id);
                          try {
                            await onRestore(p.id);
                          } catch (e) {
                            setError(String(e));
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="px-3.5 py-1.5 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 transition cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Восстановить
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>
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
                          onClick={() => setEditingProfile({ ...p })}
                          disabled={isBusy}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer disabled:opacity-30"
                          title="Редактировать профиль (название, прокси, заметки)"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleRegenClick(p)}
                          disabled={isBusy}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer disabled:opacity-30"
                          title="Сменить конфигурацию / отпечаток (Canvas/WebGL/CPU)"
                        >
                          <Dices className="w-3.5 h-3.5" />
                        </button>
                        {profiles.length > 1 && (
                          <button
                            onClick={() =>
                              setConfirmAction({ kind: "delete", profile: p })
                            }
                            disabled={isBusy}
                            className="p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-zinc-800 transition cursor-pointer disabled:opacity-30"
                            title="Удалить профиль (переместить в историю)"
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
                          {p.fingerprint.osPreset.toUpperCase()} •{" "}
                          {p.fingerprint.screenWidth}×{p.fingerprint.screenHeight}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 truncate">
                        <Cpu className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span className="truncate">
                          {p.fingerprint.cpuCores} ядер • {p.fingerprint.webglVendor}
                        </span>
                      </div>
                      <div className="col-span-2 flex items-center gap-1.5 truncate">
                        <Clock className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span className="truncate">
                          {p.fingerprint.timezone || "Europe/Moscow"} •{" "}
                          {p.fingerprint.language || "ru-RU"}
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
                  <div className="pt-2 border-t border-zinc-800/80 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-zinc-500 truncate max-w-[140px]">
                      {p.notes || "Готов к запуску"}
                    </span>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openCookiesModal(p)}
                        title="Импорт / экспорт кук (JSON / Netscape)"
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-zinc-800/90 hover:bg-zinc-700 text-zinc-300 transition cursor-pointer flex items-center gap-1"
                      >
                        <Cookie className="w-3 h-3 gx-accent-text" />
                        Куки
                      </button>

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
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Confirmation Modal (Config change on open profile / Delete / Permanent purge) */}
      {confirmAction && (
        <div
          onClick={() => setConfirmAction(null)}
          className="fixed inset-0 bg-black/70 backdrop-blur-xs z-50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#121418] border border-zinc-800 rounded-2xl p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4 text-amber-400" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white">
                  {confirmAction.kind === "regen"
                    ? `Сменить конфигурацию «${confirmAction.profile.name}»?`
                    : confirmAction.kind === "delete"
                    ? `Удалить профиль «${confirmAction.profile.name}»?`
                    : `Удалить «${confirmAction.entry.profile.name}» навсегда?`}
                </h3>
                <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                  {confirmAction.kind === "regen"
                    ? "В этом профиле сейчас открыты окна/вкладки. Смена отпечатка (Canvas/WebGL/CPU) остановит текущую сессию (вкладки сохранятся) и сгенерирует новое устройство."
                    : confirmAction.kind === "delete"
                    ? "Профиль будет перемещён во вкладку «История» вместе со всеми куками и вкладками — при необходимости его можно будет восстановить в один клик."
                    : "Все файлы профиля, куки и вкладки будут безвозвратно удалены с диска. Это действие нельзя отменить."}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-3.5 py-2 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={executeConfirmedAction}
                className={`px-4 py-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  confirmAction.kind === "regen"
                    ? "gx-accent-bg text-[#0b0c0e] hover:brightness-110"
                    : "bg-red-600 hover:bg-red-500 text-white"
                }`}
              >
                {confirmAction.kind === "regen"
                  ? "Да, сменить"
                  : confirmAction.kind === "delete"
                  ? "Удалить в историю"
                  : "Удалить навсегда"}
              </button>
            </div>
          </div>
        </div>
      )}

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

            <div className="grid grid-cols-2 gap-3 items-end">
              <SearchableCombobox
                label="Часовой пояс (UTC / город)"
                value={timezone}
                onChange={setTimezone}
                options={timezoneOptions}
                placeholder="Например: -1, +3, Tokyo..."
              />
              <SearchableCombobox
                label="Язык (код / поиск)"
                value={language}
                onChange={setLanguage}
                options={LANGUAGE_OPTIONS}
                placeholder="ru-RU, en-US, ko-KR..."
              />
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
              <div className="space-y-2">
                <label className="block text-xs text-zinc-400">
                  Адрес прокси (socks5://user:pass@ip:port или http://ip:port)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={customProxy}
                    onChange={(e) => {
                      setCustomProxy(e.target.value);
                      setProxyResult(null);
                    }}
                    placeholder="socks5://user:pass@123.45.67.89:1080"
                    className="flex-1 bg-[#0c0e11] border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none"
                  />
                  <button
                    type="button"
                    disabled={proxyChecking || !customProxy.trim()}
                    onClick={() => handleCheckProxy(customProxy)}
                    className="px-3 py-2 rounded-lg text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition cursor-pointer disabled:opacity-40 flex items-center gap-1.5 shrink-0"
                  >
                    {proxyChecking ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wifi className="w-3.5 h-3.5 gx-accent-text" />
                    )}
                    Проверить
                  </button>
                </div>

                {proxyResult && (
                  <div
                    className={`px-3 py-2 rounded-lg border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                      proxyResult.ok
                        ? "bg-emerald-950/40 border-emerald-800/50 text-emerald-300"
                        : "bg-red-950/40 border-red-800/50 text-red-300"
                    }`}
                  >
                    {proxyResult.ok ? (
                      <>
                        <span>
                          <b className="text-white">{proxyResult.ip}</b> •{" "}
                          {proxyResult.countryCode} {proxyResult.city || proxyResult.country} •{" "}
                          {proxyResult.latencyMs} мс
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (proxyResult.timezone) setTimezone(proxyResult.timezone);
                            if (proxyResult.language) setLanguage(proxyResult.language);
                          }}
                          className="px-2 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 font-semibold cursor-pointer"
                        >
                          Подобрать гео по IP
                        </button>
                      </>
                    ) : (
                      <span>{proxyResult.error || "Прокси не отвечает"}</span>
                    )}
                  </div>
                )}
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

      {/* Edit Profile Modal (preserves existing fingerprint & cookies) */}
      {editingProfile && (
        <div
          onClick={() => setEditingProfile(null)}
          className="fixed inset-0 bg-black/70 backdrop-blur-xs z-50 flex items-center justify-center p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              try {
                await onUpdate({
                  ...editingProfile,
                  name: editingProfile.name.trim() || "Профиль",
                });
                setEditingProfile(null);
              } catch (err) {
                setError(String(err));
              }
            }}
            className="w-full max-w-md bg-[#121418] border border-zinc-800 rounded-2xl p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Редактировать профиль
                </h3>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  Отпечаток устройства и куки останутся без изменений
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingProfile(null)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Название профиля
              </label>
              <input
                type="text"
                value={editingProfile.name}
                onChange={(e) =>
                  setEditingProfile({ ...editingProfile, name: e.target.value })
                }
                className="w-full bg-[#0c0e11] border border-zinc-800 focus:border-[var(--accent)] rounded-lg px-3 py-2 text-sm text-white outline-none"
                autoFocus
              />
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Метка / тег
              </label>
              <input
                type="text"
                value={editingProfile.tag}
                onChange={(e) =>
                  setEditingProfile({ ...editingProfile, tag: e.target.value })
                }
                className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">
                Цвет метки
              </label>
              <div className="flex items-center gap-2">
                {TAG_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() =>
                      setEditingProfile({ ...editingProfile, tagColor: c })
                    }
                    className={`w-6 h-6 rounded-md cursor-pointer transition ${
                      editingProfile.tagColor === c
                        ? "ring-2 ring-white scale-110"
                        : "opacity-75 hover:opacity-100"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Режим сети
              </label>
              <select
                value={editingProfile.networkMode}
                onChange={(e) =>
                  setEditingProfile({
                    ...editingProfile,
                    networkMode: e.target.value,
                  })
                }
                className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white outline-none"
              >
                <option value="zapretone">
                  Встроенный ZapretOne (бесплатный обход)
                </option>
                <option value="custom">
                  Свой прокси (SOCKS5 / HTTP — свой IP)
                </option>
                <option value="direct">Прямое подключение</option>
              </select>
            </div>

            {editingProfile.networkMode === "custom" && (
              <div className="space-y-2">
                <label className="block text-xs text-zinc-400">
                  Адрес прокси
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={editingProfile.customProxy}
                    onChange={(e) => {
                      setProxyResult(null);
                      setEditingProfile({
                        ...editingProfile,
                        customProxy: e.target.value,
                      });
                    }}
                    placeholder="socks5://user:pass@1.2.3.4:1080 или http://..."
                    className="flex-1 bg-[#0c0e11] border border-zinc-800 focus:border-[var(--accent)] rounded-lg px-3 py-2 text-xs text-white outline-none font-mono"
                  />
                  <button
                    type="button"
                    disabled={proxyChecking || !editingProfile.customProxy.trim()}
                    onClick={() => handleCheckProxy(editingProfile.customProxy)}
                    className="px-3 py-2 rounded-lg text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition cursor-pointer disabled:opacity-40 flex items-center gap-1.5 shrink-0"
                  >
                    {proxyChecking ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wifi className="w-3.5 h-3.5 gx-accent-text" />
                    )}
                    Проверить
                  </button>
                </div>

                {proxyResult && (
                  <div
                    className={`px-3 py-2 rounded-lg border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                      proxyResult.ok
                        ? "bg-emerald-950/40 border-emerald-800/50 text-emerald-300"
                        : "bg-red-950/40 border-red-800/50 text-red-300"
                    }`}
                  >
                    {proxyResult.ok ? (
                      <>
                        <span>
                          <b className="text-white">{proxyResult.ip}</b> •{" "}
                          {proxyResult.countryCode} {proxyResult.city || proxyResult.country} •{" "}
                          {proxyResult.latencyMs} мс
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingProfile({
                              ...editingProfile,
                              fingerprint: {
                                ...editingProfile.fingerprint,
                                timezone:
                                  proxyResult.timezone || editingProfile.fingerprint.timezone,
                                language:
                                  proxyResult.language || editingProfile.fingerprint.language,
                              },
                            })
                          }
                          className="px-2 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 font-semibold cursor-pointer"
                        >
                          Подобрать гео по IP
                        </button>
                      </>
                    ) : (
                      <span>{proxyResult.error || "Прокси не отвечает"}</span>
                    )}
                  </div>
                )}

                {runningIds.includes(editingProfile.id) && (
                  <p className="text-[11px] text-amber-400/90 mt-1">
                    Профиль запущен — новый прокси применится после его перезапуска.
                  </p>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs text-zinc-400 mb-1">Заметки</label>
              <input
                type="text"
                value={editingProfile.notes}
                onChange={(e) =>
                  setEditingProfile({ ...editingProfile, notes: e.target.value })
                }
                placeholder="Короткое описание профиля"
                className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3 items-end">
              <SearchableCombobox
                label="Часовой пояс (UTC / город)"
                value={editingProfile.fingerprint.timezone || ""}
                onChange={(val) =>
                  setEditingProfile({
                    ...editingProfile,
                    fingerprint: {
                      ...editingProfile.fingerprint,
                      timezone: val,
                    },
                  })
                }
                options={timezoneOptions}
                placeholder="Например: -1, +3, Tokyo..."
              />
              <SearchableCombobox
                label="Язык (код / поиск)"
                value={editingProfile.fingerprint.language || ""}
                onChange={(val) =>
                  setEditingProfile({
                    ...editingProfile,
                    fingerprint: {
                      ...editingProfile.fingerprint,
                      language: val,
                    },
                  })
                }
                options={LANGUAGE_OPTIONS}
                placeholder="ru-RU, en-US, ko-KR..."
              />
            </div>

            <div className="pt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingProfile(null)}
                className="px-4 py-2 rounded-lg text-xs text-zinc-300 bg-zinc-800 hover:bg-zinc-700 cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 cursor-pointer"
              >
                Сохранить
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cookies Import / Export Modal */}
      {cookieProfile && (
        <div
          onClick={() => setCookieProfile(null)}
          className="fixed inset-0 bg-black/70 backdrop-blur-xs z-50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-[#121418] border border-zinc-800 rounded-2xl p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Cookie className="w-4 h-4 gx-accent-text" />
                  Куки профиля «{cookieProfile.name}»
                </h3>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  Поддерживается JSON (Cookie-Editor / Dolphin) и Netscape (.txt)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCookieProfile(null)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <textarea
              rows={8}
              value={cookieText}
              onChange={(e) => setCookieText(e.target.value)}
              placeholder='Вставьте JSON-массив кук [{"domain": ".youtube.com", "name": "...", "value": "..."}] или Netscape .txt, либо нажмите «Экспортировать»'
              className="w-full bg-[#0c0e11] border border-zinc-800 focus:border-[var(--accent)] rounded-xl p-3 text-xs font-mono text-zinc-200 outline-none resize-none"
            />

            {cookieNotice && (
              <div
                className={`px-3 py-2 rounded-lg border text-xs ${
                  cookieNotice.kind === "ok"
                    ? "bg-emerald-950/40 border-emerald-800/50 text-emerald-300"
                    : "bg-red-950/40 border-red-800/50 text-red-300"
                }`}
              >
                {cookieNotice.text}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={cookieBusy}
                  onClick={handleExportCookies}
                  className="px-3 py-2 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer disabled:opacity-50"
                >
                  Экспортировать куки
                </button>
                {cookieText.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(cookieText);
                      setCookieNotice({ kind: "ok", text: "Скопировано в буфер обмена!" });
                    }}
                    className="px-3 py-2 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer flex items-center gap-1"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Копировать
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={cookieBusy || !cookieText.trim()}
                onClick={handleImportCookies}
                className="px-4 py-2 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                Импортировать
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
