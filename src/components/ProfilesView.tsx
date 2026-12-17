import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Cookie,
  Copy,
  Cpu,
  Dices,
  FileUp,
  Globe,
  History,
  Layers,
  Loader2,
  Monitor,
  Pencil,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Search,
  Shield,
  Square,
  Trash2,
  Upload,
  Wifi,
  X,
} from "lucide-react";
import type {
  BrowserProfile,
  CreateProfilePayload,
  DeletedProfileEntry,
  EnvironmentStatus,
  ProxyCheckResult,
  SavedProxy,
} from "../types";
import {
  bulkCreateProfiles,
  checkProxyGeo,
  exportProfileCookies,
  exportProfileZip,
  importChromeBookmarks,
  importProfileCookies,
  importProfileZip,
} from "../api";

interface ProfilesViewProps {
  profiles: BrowserProfile[];
  deletedProfiles: DeletedProfileEntry[];
  proxies: SavedProxy[];
  runningIds: string[];
  openTabIds: string[];
  env: EnvironmentStatus;
  syncActive: boolean;
  onLaunch: (id: string) => Promise<void>;
  onStop: (id: string) => Promise<void>;
  onCreate: (input: CreateProfilePayload) => Promise<void>;
  onUpdate: (profile: BrowserProfile) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onRestore: (id: string) => Promise<void>;
  onPurgeDeleted: (id: string) => Promise<void>;
  onRegenerateFingerprint: (id: string, osPreset: string) => Promise<void>;
  onProfilesReload: () => Promise<void>;
  onStartSync: (masterId: string, slaveIds: string[]) => Promise<void>;
  onStopSync: () => Promise<void>;
  onOpenWizard: () => void;
}

type ConfirmAction =
  | { kind: "regen"; profile: BrowserProfile; isRunning: boolean }
  | { kind: "delete"; profile: BrowserProfile }
  | { kind: "purge"; entry: DeletedProfileEntry };

const OS_VERSION_PRESETS: Record<string, Array<{ value: string; label: string }>> = {
  windows: [
    { value: "Windows NT 10.0; Win64; x64", label: "Windows 10 / 11 (NT 10.0, 64-bit)" },
    { value: "Windows NT 6.3; Win64; x64", label: "Windows 8.1 (NT 6.3, 64-bit)" },
    { value: "Windows NT 6.1; Win64; x64", label: "Windows 7 (NT 6.1, 64-bit)" },
  ],
  macos: [
    { value: "Intel Mac OS X 10.15", label: "macOS 11–15 Sequoia/Sonoma (10.15)" },
    { value: "Intel Mac OS X 10.14", label: "macOS Mojave (10.14)" },
    { value: "Intel Mac OS X 10.13", label: "macOS High Sierra (10.13)" },
  ],
  linux: [
    { value: "Linux x86_64", label: "Linux x86_64 (Ubuntu / Debian / Arch)" },
  ],
};

function isNonGeckoUa(ua: string): boolean {
  const s = ua.trim();
  if (!s) return false;
  if (/Chrome\/|Chromium\/|Edg\/|OPR\//i.test(s)) return true;
  if (/Safari\//i.test(s) && !/Firefox\//i.test(s)) return true;
  return false;
}

const PROFILE_STATUSES: Array<{
  id: string;
  label: string;
  cls: string;
}> = [
  { id: "new", label: "Новый", cls: "bg-zinc-800 text-zinc-300 border-zinc-700" },
  { id: "warming", label: "Прогрев", cls: "bg-amber-500/15 text-amber-300 border-amber-500/30" },
  { id: "ready", label: "Готов", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" },
  { id: "active", label: "В работе", cls: "bg-sky-500/15 text-sky-300 border-sky-500/30" },
  { id: "checkpoint", label: "Чекпоинт", cls: "bg-rose-500/15 text-rose-300 border-rose-500/30" },
];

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

function ProxyPoolPicker({
  proxies,
  profiles,
  currentUrl,
  onPick,
}: {
  proxies: SavedProxy[];
  profiles: BrowserProfile[];
  currentUrl: string;
  onPick: (px: SavedProxy) => void;
}) {
  const usedUrls = useMemo(() => {
    const set = new Set<string>();
    for (const p of profiles) {
      if (p.networkMode === "custom" && p.customProxy.trim()) {
        set.add(p.customProxy.trim());
      }
    }
    return set;
  }, [profiles]);

  const selectedId = proxies.find((px) => px.url === currentUrl.trim())?.id ?? "";

  return (
    <div>
      <label className="block text-xs text-zinc-400 mb-1">
        Выбрать из менеджера прокси
      </label>
      <select
        value={selectedId}
        onChange={(e) => {
          const px = proxies.find((x) => x.id === e.target.value);
          if (px) onPick(px);
        }}
        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-3 py-2 text-xs text-white outline-none"
      >
        <option value="">— Ввести вручную —</option>
        {proxies.map((px) => {
          const busy = usedUrls.has(px.url.trim());
          const statusMark = px.status === "ok" ? "✓" : px.status === "error" ? "✗" : "•";
          const geo = [px.countryCode, px.city].filter(Boolean).join(" ");
          const ping = px.status === "ok" && px.latencyMs != null ? ` · ${px.latencyMs} мс` : "";
          return (
            <option key={px.id} value={px.id}>
              {`${statusMark} ${px.name}${geo ? ` · ${geo}` : ""}${ping}${busy ? " · занят" : ""}`}
            </option>
          );
        })}
      </select>
    </div>
  );
}

export function ProfilesView({
  profiles,
  deletedProfiles,
  proxies,
  runningIds,
  openTabIds,
  env,
  syncActive,
  onLaunch,
  onStop,
  onCreate,
  onUpdate,
  onDelete,
  onRestore,
  onPurgeDeleted,
  onRegenerateFingerprint,
  onProfilesReload,
  onStartSync,
  onStopSync,
  onOpenWizard,
}: ProfilesViewProps) {
  const [subTab, setSubTab] = useState<"active" | "history">("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const timezoneOptions = useMemo(() => buildAllTimezones(), []);
  const [showCreate, setShowCreate] = useState(false);
  const [showBulkCreate, setShowBulkCreate] = useState(false);
  const [showImportZip, setShowImportZip] = useState(false);
  const [showSyncModal, setShowSyncModal] = useState(false);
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

  // Bulk Create state
  const [bulkPrefix, setBulkPrefix] = useState("Аккаунт");
  const [bulkCount, setBulkCount] = useState(5);
  const [bulkOs, setBulkOs] = useState("windows");
  const [bulkTag, setBulkTag] = useState("Ферма");
  const [bulkColor, setBulkColor] = useState("#3b82f6");
  const [bulkAssignProxies, setBulkAssignProxies] = useState(true);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Zip Import state
  const [zipImportPath, setZipImportPath] = useState("");
  const [zipBusy, setZipBusy] = useState(false);

  // Action Synchronizer modal state
  const [syncMasterId, setSyncMasterId] = useState("");
  const [syncSlaveIds, setSyncSlaveIds] = useState<string[]>([]);

  // Create form state
  const [name, setName] = useState("");
  const [tag, setTag] = useState("Личный");
  const [tagColor, setTagColor] = useState("#7a8f52");
  const [networkMode, setNetworkMode] = useState("zapretone");
  const [customProxy, setCustomProxy] = useState("");
  const [osPreset, setOsPreset] = useState("windows");
  const [timezone, setTimezone] = useState("Europe/Moscow");
  const [language, setLanguage] = useState("ru-RU");
  const [geoLat, setGeoLat] = useState<number | null>(null);
  const [geoLon, setGeoLon] = useState<number | null>(null);
  const [webrtcIp, setWebrtcIp] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [showCreateAdv, setShowCreateAdv] = useState(false);
  const [showCreateCookies, setShowCreateCookies] = useState(false);
  const [showEditAdv, setShowEditAdv] = useState(false);
  const [customOscpu, setCustomOscpu] = useState("");
  const [customUa, setCustomUa] = useState("");
  const [customScreenW, setCustomScreenW] = useState("");
  const [customScreenH, setCustomScreenH] = useState("");
  const [customCpu, setCustomCpu] = useState("");
  const [customRam, setCustomRam] = useState("");
  const [customDpr, setCustomDpr] = useState("");
  const [customGpuVendor, setCustomGpuVendor] = useState("");
  const [customGpuRenderer, setCustomGpuRenderer] = useState("");
  const [initialCookies, setInitialCookies] = useState("");

  const handleLoadCookieFile = (
    e: React.ChangeEvent<HTMLInputElement>,
    onLoaded: (text: string, fileName: string) => void
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onLoaded(reader.result, file.name);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const filteredProfiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return profiles.filter((p) => {
      const st = p.status || "new";
      if (statusFilter !== "all" && st !== statusFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.tag.toLowerCase().includes(q) ||
        p.notes.toLowerCase().includes(q) ||
        p.customProxy.toLowerCase().includes(q)
      );
    });
  }, [profiles, searchQuery, statusFilter]);

  const runningRegularProfiles = useMemo(
    () => profiles.filter((p) => runningIds.includes(p.id)),
    [profiles, runningIds]
  );

  const handleBulkCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBulkBusy(true);
    setError(null);
    try {
      const created = await bulkCreateProfiles({
        prefix: bulkPrefix,
        count: bulkCount,
        osPreset: bulkOs,
        tag: bulkTag,
        tagColor: bulkColor,
        assignFreeProxies: bulkAssignProxies,
      });
      await onProfilesReload();
      setShowBulkCreate(false);
      setNotice(`Массово создано профилей: ${created.length}`);
    } catch (err) {
      setError(String(err));
    } finally {
      setBulkBusy(false);
    }
  };

  const handleExportZip = async (p: BrowserProfile) => {
    setError(null);
    setBusyId(p.id);
    try {
      const path = await exportProfileZip(p.id);
      setNotice(`Бэкап «${p.name}» сохранён: ${path}`);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleImportZipSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!zipImportPath.trim()) return;
    setZipBusy(true);
    setError(null);
    try {
      const imported = await importProfileZip(zipImportPath);
      await onProfilesReload();
      setZipImportPath("");
      setShowImportZip(false);
      setNotice(`Профиль «${imported.name}» успешно импортирован из .zip!`);
    } catch (err) {
      setError(String(err));
    } finally {
      setZipBusy(false);
    }
  };

  const openSyncModal = () => {
    const running = runningRegularProfiles;
    const master = running[0]?.id ?? "";
    const slaves = running.slice(1).map((p) => p.id);
    setSyncMasterId(master);
    setSyncSlaveIds(slaves);
    setShowSyncModal(true);
  };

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
        geoLatitude: geoLat,
        geoLongitude: geoLon,
        webrtcIp,
        userAgent: customUa.trim() || null,
        oscpu: customOscpu.trim() || null,
        screenWidth: customScreenW ? parseInt(customScreenW, 10) || null : null,
        screenHeight: customScreenH ? parseInt(customScreenH, 10) || null : null,
        cpuCores: customCpu ? parseInt(customCpu, 10) || null : null,
        deviceMemory: customRam ? parseInt(customRam, 10) || null : null,
        devicePixelRatio: customDpr ? parseFloat(customDpr) || null : null,
        webglVendor: customGpuVendor.trim() || null,
        webglRenderer: customGpuRenderer.trim() || null,
        initialCookies: initialCookies.trim() || null,
        notes,
      });
      setName("");
      setCustomProxy("");
      setGeoLat(null);
      setGeoLon(null);
      setWebrtcIp(null);
      setCustomOscpu("");
      setCustomUa("");
      setCustomScreenW("");
      setCustomScreenH("");
      setCustomCpu("");
      setCustomRam("");
      setCustomDpr("");
      setCustomGpuVendor("");
      setCustomGpuRenderer("");
      setInitialCookies("");
      setShowCreateAdv(false);
      setShowCreateCookies(false);
      setNotes("");
      setShowCreate(false);
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <div className="h-full flex flex-col p-6 overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight">
            Профили браузера
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Изолированные антидетект-сессии Camoufox с отдельными куками, отпечатками и маршрутом сети
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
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
            onClick={openSyncModal}
            className={`px-3 py-2 rounded-lg text-xs font-medium border transition cursor-pointer flex items-center gap-1.5 ${
              syncActive
                ? "bg-rose-500/20 border-rose-500/50 text-rose-200 animate-pulse"
                : "bg-[#121418] hover:bg-zinc-800 border-zinc-800 text-zinc-200"
            }`}
            title="Синхронизатор действий: повторяйте клики и ввод текста сразу на нескольких профилях"
          >
            <Radio className="w-3.5 h-3.5 gx-accent-text" />
            {syncActive ? "Синхр. активна" : "Синхронизатор"}
          </button>

          <button
            type="button"
            onClick={() => setShowImportZip(true)}
            className="px-3 py-2 rounded-lg text-xs font-medium bg-[#121418] hover:bg-zinc-800 border border-zinc-800 text-zinc-200 transition cursor-pointer flex items-center gap-1.5"
            title="Восстановить профиль из .zip бэкапа"
          >
            <Upload className="w-3.5 h-3.5 text-sky-400" />
            Импорт .zip
          </button>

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
            type="button"
            onClick={() => setShowBulkCreate(true)}
            className="px-3 py-2 rounded-lg text-xs font-medium bg-[#121418] hover:bg-zinc-800 border border-zinc-800 text-zinc-200 transition cursor-pointer flex items-center gap-1.5"
            title="Массово создать от 2 до 20 профилей с авто-раздачей прокси"
          >
            <Layers className="w-3.5 h-3.5 text-amber-400" />
            Массово (+N)
          </button>

          <button
            onClick={() => {
              setProxyResult(null);
              setGeoLat(null);
              setGeoLon(null);
              setWebrtcIp(null);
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

          {/* Search & Status Filter bar */}
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Поиск по имени, тегу, прокси..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#121418] border border-zinc-800 focus:border-[var(--accent)] text-xs text-white placeholder-zinc-500 outline-none"
              />
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setStatusFilter("all")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer ${
                  statusFilter === "all"
                    ? "gx-accent-soft text-white gx-accent-border"
                    : "bg-[#121418] text-zinc-400 border-zinc-800 hover:text-zinc-200"
                }`}
              >
                Все ({profiles.length})
              </button>
              {PROFILE_STATUSES.map((st) => {
                const cnt = profiles.filter((p) => (p.status || "new") === st.id).length;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStatusFilter(st.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer ${
                      statusFilter === st.id
                        ? st.cls
                        : "bg-[#121418] text-zinc-400 border-zinc-800 hover:text-zinc-200"
                    }`}
                  >
                    {st.label} ({cnt})
                  </button>
                );
              })}
            </div>
          </div>

          {/* Profile cards grid */}
          <div className="flex-1 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-3.5 content-start pr-1">
            {filteredProfiles.map((p) => {
              const isRunning = runningIds.includes(p.id);
              const isBusy = busyId === p.id;
              const currentStatus = PROFILE_STATUSES.find((s) => s.id === (p.status || "new")) ?? PROFILE_STATUSES[0];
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
                          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                            <span
                              className="text-[10px] font-medium px-2 py-0.5 rounded-full"
                              style={{
                                backgroundColor: `${p.tagColor}22`,
                                color: p.tagColor,
                              }}
                            >
                              {p.tag}
                            </span>
                            <select
                              value={p.status || "new"}
                              onChange={(e) =>
                                onUpdate({ ...p, status: e.target.value }).catch((err) =>
                                  setError(String(err))
                                )
                              }
                              title="Изменить статус профиля"
                              className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full border outline-none cursor-pointer ${currentStatus.cls}`}
                            >
                              {PROFILE_STATUSES.map((st) => (
                                <option
                                  key={st.id}
                                  value={st.id}
                                  className="bg-[#121418] text-zinc-200"
                                >
                                  {st.label}
                                </option>
                              ))}
                            </select>
                            <span className="text-[11px] text-zinc-500">
                              {p.createdAt}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => handleExportZip(p)}
                          disabled={isBusy}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-sky-300 hover:bg-zinc-800 transition cursor-pointer disabled:opacity-30"
                          title="Экспортировать полный бэкап профиля (.zip на рабочий стол)"
                        >
                          <Archive className="w-3.5 h-3.5" />
                        </button>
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
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-[#13161a] border gx-accent-border rounded-2xl p-5 shadow-2xl space-y-3.5"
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
                {proxies.length > 0 && (
                  <ProxyPoolPicker
                    proxies={proxies}
                    profiles={profiles}
                    currentUrl={customProxy}
                    onPick={(px) => {
                      setCustomProxy(px.url);
                      setProxyResult(null);
                      if (px.status === "ok") {
                        if (px.timezone) setTimezone(px.timezone);
                        if (px.language) setLanguage(px.language);
                        setGeoLat(px.lat ?? null);
                        setGeoLon(px.lon ?? null);
                        setWebrtcIp(px.ip ?? null);
                      }
                    }}
                  />
                )}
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

                {webrtcIp && (
                  <p className="text-[10px] text-emerald-400/90">
                    Гео применено: WebRTC IP {webrtcIp}
                    {geoLat != null && geoLon != null
                      ? ` · координаты ${geoLat.toFixed(2)}, ${geoLon.toFixed(2)}`
                      : ""}
                  </p>
                )}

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
                            setGeoLat(proxyResult.lat ?? null);
                            setGeoLon(proxyResult.lon ?? null);
                            setWebrtcIp(proxyResult.ip ?? null);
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

            {/* Collapsible: Advanced Fingerprint (OS Version, User-Agent, Hardware) */}
            <div className="rounded-xl border border-zinc-800/90 bg-[#0d1014] overflow-hidden">
              <button
                type="button"
                onClick={() => setShowCreateAdv((v) => !v)}
                className="w-full px-3 py-2 flex items-center justify-between text-xs font-medium text-zinc-300 hover:text-white cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  {showCreateAdv ? (
                    <ChevronDown className="w-3.5 h-3.5 gx-accent-text" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />
                  )}
                  Версия ОС, User-Agent и железо (для купленных аккаунтов)
                </span>
                <span className="text-[10px] text-zinc-500">авто, если пусто</span>
              </button>

              {showCreateAdv && (
                <div className="px-3 pb-3 pt-1 space-y-2.5 border-t border-zinc-800/70">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      Конкретная версия ОС (oscpu)
                    </label>
                    <select
                      value={
                        (OS_VERSION_PRESETS[osPreset] ?? OS_VERSION_PRESETS.windows).some(
                          (o) => o.value === customOscpu
                        )
                          ? customOscpu
                          : ""
                      }
                      onChange={(e) => setCustomOscpu(e.target.value)}
                      className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none mb-1.5"
                    >
                      <option value="">По умолчанию для выбранной ОС</option>
                      {(OS_VERSION_PRESETS[osPreset] ?? OS_VERSION_PRESETS.windows).map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={customOscpu}
                      onChange={(e) => setCustomOscpu(e.target.value)}
                      placeholder="Или введите свою строку oscpu (например: Windows NT 6.1; Win64; x64)"
                      className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-zinc-200 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      User-Agent (оставьте пустым для безопасного авто-Gecko UA)
                    </label>
                    <input
                      type="text"
                      value={customUa}
                      onChange={(e) => setCustomUa(e.target.value)}
                      placeholder="Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:159.0) Gecko/20100101 Firefox/159.0"
                      className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-zinc-200 outline-none"
                    />
                    {isNonGeckoUa(customUa) && (
                      <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-amber-950/40 border border-amber-700/50 text-[10px] text-amber-300 leading-relaxed">
                        Внимание: это User-Agent от Chrome/Safari, а наш движок — Firefox (Gecko). Антифрод увидит несоответствие движка! Лучше оставить User-Agent пустым и подогнать только ОС, экран, CPU и видеокарту.
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Экран (ширина)</label>
                      <input
                        type="number"
                        value={customScreenW}
                        onChange={(e) => setCustomScreenW(e.target.value)}
                        placeholder="1920"
                        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Экран (высота)</label>
                      <input
                        type="number"
                        value={customScreenH}
                        onChange={(e) => setCustomScreenH(e.target.value)}
                        placeholder="1080"
                        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Масштаб (DPR)</label>
                      <select
                        value={customDpr}
                        onChange={(e) => setCustomDpr(e.target.value)}
                        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                      >
                        <option value="">Авто</option>
                        <option value="1">1.0</option>
                        <option value="1.25">1.25</option>
                        <option value="1.5">1.5</option>
                        <option value="2">2.0 (Retina)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Ядра CPU</label>
                      <input
                        type="number"
                        min={1}
                        max={128}
                        value={customCpu}
                        onChange={(e) => setCustomCpu(e.target.value)}
                        placeholder="8"
                        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">ОЗУ (ГБ)</label>
                      <input
                        type="number"
                        min={1}
                        max={128}
                        value={customRam}
                        onChange={(e) => setCustomRam(e.target.value)}
                        placeholder="16"
                        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">WebGL Vendor</label>
                      <input
                        type="text"
                        value={customGpuVendor}
                        onChange={(e) => setCustomGpuVendor(e.target.value)}
                        placeholder="Google Inc. (NVIDIA)"
                        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-zinc-200 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">WebGL Renderer (GPU)</label>
                      <input
                        type="text"
                        value={customGpuRenderer}
                        onChange={(e) => setCustomGpuRenderer(e.target.value)}
                        placeholder="ANGLE (NVIDIA, RTX 3060...)"
                        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-zinc-200 outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Collapsible: Initial Cookies Import (JSON / Netscape .txt) */}
            <div className="rounded-xl border border-zinc-800/90 bg-[#0d1014] overflow-hidden">
              <button
                type="button"
                onClick={() => setShowCreateCookies((v) => !v)}
                className="w-full px-3 py-2 flex items-center justify-between text-xs font-medium text-zinc-300 hover:text-white cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  {showCreateCookies ? (
                    <ChevronDown className="w-3.5 h-3.5 gx-accent-text" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />
                  )}
                  <Cookie className="w-3.5 h-3.5 gx-accent-text" />
                  Вставить куки при создании (JSON / Netscape .txt)
                </span>
                {initialCookies.trim() && (
                  <span className="text-[10px] text-emerald-400">загружено</span>
                )}
              </button>

              {showCreateCookies && (
                <div className="px-3 pb-3 pt-1 space-y-2 border-t border-zinc-800/70">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-zinc-500">
                      Куки автоматически применятся при первом открытии профиля
                    </span>
                    <label className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer flex items-center gap-1 shrink-0">
                      <FileUp className="w-3 h-3 gx-accent-text" />
                      Загрузить файл
                      <input
                        type="file"
                        accept=".json,.txt"
                        className="hidden"
                        onChange={(e) =>
                          handleLoadCookieFile(e, (text) => setInitialCookies(text))
                        }
                      />
                    </label>
                  </div>
                  <textarea
                    rows={4}
                    value={initialCookies}
                    onChange={(e) => setInitialCookies(e.target.value)}
                    placeholder='Вставьте JSON-массив кук [{"domain": ".facebook.com", ...}] или Netscape .txt'
                    className="w-full bg-[#0c0e11] border border-zinc-800 focus:border-[var(--accent)] rounded-lg p-2.5 text-[11px] font-mono text-zinc-200 outline-none resize-y"
                  />
                </div>
              )}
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
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-[#121418] border border-zinc-800 rounded-2xl p-5 shadow-2xl space-y-4"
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
                {proxies.length > 0 && (
                  <ProxyPoolPicker
                    proxies={proxies}
                    profiles={profiles.filter((x) => x.id !== editingProfile.id)}
                    currentUrl={editingProfile.customProxy}
                    onPick={(px) => {
                      setProxyResult(null);
                      const ok = px.status === "ok";
                      setEditingProfile({
                        ...editingProfile,
                        customProxy: px.url,
                        fingerprint: ok
                          ? {
                              ...editingProfile.fingerprint,
                              timezone: px.timezone || editingProfile.fingerprint.timezone,
                              language: px.language || editingProfile.fingerprint.language,
                              geoLatitude: px.lat ?? null,
                              geoLongitude: px.lon ?? null,
                              webrtcIp: px.ip ?? null,
                            }
                          : editingProfile.fingerprint,
                      });
                    }}
                  />
                )}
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

                {editingProfile.fingerprint.webrtcIp && (
                  <p className="text-[10px] text-emerald-400/90">
                    Гео применено: WebRTC IP {editingProfile.fingerprint.webrtcIp}
                    {editingProfile.fingerprint.geoLatitude != null &&
                    editingProfile.fingerprint.geoLongitude != null
                      ? ` · координаты ${editingProfile.fingerprint.geoLatitude.toFixed(2)}, ${editingProfile.fingerprint.geoLongitude.toFixed(2)}`
                      : ""}
                  </p>
                )}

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
                                geoLatitude: proxyResult.lat ?? null,
                                geoLongitude: proxyResult.lon ?? null,
                                webrtcIp: proxyResult.ip ?? null,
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

            {/* Collapsible: Advanced Fingerprint Editor (OS Version, User-Agent, Hardware) */}
            <div className="rounded-xl border border-zinc-800/90 bg-[#0d1014] overflow-hidden">
              <button
                type="button"
                onClick={() => setShowEditAdv((v) => !v)}
                className="w-full px-3 py-2 flex items-center justify-between text-xs font-medium text-zinc-300 hover:text-white cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  {showEditAdv ? (
                    <ChevronDown className="w-3.5 h-3.5 gx-accent-text" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />
                  )}
                  Версия ОС, User-Agent и железо
                </span>
                <span className="text-[10px] text-zinc-500">
                  {editingProfile.fingerprint.screenWidth}×{editingProfile.fingerprint.screenHeight} · {editingProfile.fingerprint.cpuCores}c
                </span>
              </button>

              {showEditAdv && (
                <div className="px-3 pb-3 pt-1 space-y-2.5 border-t border-zinc-800/70">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      Конкретная версия ОС (oscpu)
                    </label>
                    <select
                      value={
                        (
                          OS_VERSION_PRESETS[editingProfile.fingerprint.osPreset] ??
                          OS_VERSION_PRESETS.windows
                        ).some((o) => o.value === (editingProfile.fingerprint.oscpu || ""))
                          ? editingProfile.fingerprint.oscpu || ""
                          : ""
                      }
                      onChange={(e) => {
                        if (!e.target.value) return;
                        setEditingProfile({
                          ...editingProfile,
                          fingerprint: {
                            ...editingProfile.fingerprint,
                            oscpu: e.target.value,
                          },
                        });
                      }}
                      className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none mb-1.5"
                    >
                      <option value="">— Выбрать пресет версии ОС —</option>
                      {(
                        OS_VERSION_PRESETS[editingProfile.fingerprint.osPreset] ??
                        OS_VERSION_PRESETS.windows
                      ).map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={editingProfile.fingerprint.oscpu || ""}
                      onChange={(e) =>
                        setEditingProfile({
                          ...editingProfile,
                          fingerprint: {
                            ...editingProfile.fingerprint,
                            oscpu: e.target.value,
                          },
                        })
                      }
                      placeholder="Windows NT 10.0; Win64; x64"
                      className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-zinc-200 outline-none"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] text-zinc-400">User-Agent</label>
                      {editingProfile.fingerprint.customUserAgent && (
                        <button
                          type="button"
                          onClick={() =>
                            setEditingProfile({
                              ...editingProfile,
                              fingerprint: {
                                ...editingProfile.fingerprint,
                                customUserAgent: false,
                              },
                            })
                          }
                          className="text-[10px] text-sky-400 hover:underline cursor-pointer"
                        >
                          Вернуть авто-синхронизацию версии
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={editingProfile.fingerprint.userAgent}
                      onChange={(e) =>
                        setEditingProfile({
                          ...editingProfile,
                          fingerprint: {
                            ...editingProfile.fingerprint,
                            userAgent: e.target.value,
                            customUserAgent: true,
                          },
                        })
                      }
                      className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-zinc-200 outline-none"
                    />
                    {isNonGeckoUa(editingProfile.fingerprint.userAgent) && (
                      <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-amber-950/40 border border-amber-700/50 text-[10px] text-amber-300 leading-relaxed">
                        Внимание: это User-Agent от Chrome/Safari, а наш движок — Firefox (Gecko). Антифрод увидит несоответствие движка!
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Экран (ширина)</label>
                      <input
                        type="number"
                        value={editingProfile.fingerprint.screenWidth}
                        onChange={(e) =>
                          setEditingProfile({
                            ...editingProfile,
                            fingerprint: {
                              ...editingProfile.fingerprint,
                              screenWidth: parseInt(e.target.value, 10) || 1920,
                            },
                          })
                        }
                        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Экран (высота)</label>
                      <input
                        type="number"
                        value={editingProfile.fingerprint.screenHeight}
                        onChange={(e) =>
                          setEditingProfile({
                            ...editingProfile,
                            fingerprint: {
                              ...editingProfile.fingerprint,
                              screenHeight: parseInt(e.target.value, 10) || 1080,
                            },
                          })
                        }
                        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Масштаб (DPR)</label>
                      <select
                        value={String(editingProfile.fingerprint.devicePixelRatio ?? 1)}
                        onChange={(e) =>
                          setEditingProfile({
                            ...editingProfile,
                            fingerprint: {
                              ...editingProfile.fingerprint,
                              devicePixelRatio: parseFloat(e.target.value) || 1,
                            },
                          })
                        }
                        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                      >
                        <option value="1">1.0</option>
                        <option value="1.25">1.25</option>
                        <option value="1.5">1.5</option>
                        <option value="2">2.0 (Retina)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Ядра CPU</label>
                      <input
                        type="number"
                        min={1}
                        max={128}
                        value={editingProfile.fingerprint.cpuCores}
                        onChange={(e) =>
                          setEditingProfile({
                            ...editingProfile,
                            fingerprint: {
                              ...editingProfile.fingerprint,
                              cpuCores: parseInt(e.target.value, 10) || 8,
                            },
                          })
                        }
                        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">ОЗУ (ГБ)</label>
                      <input
                        type="number"
                        min={1}
                        max={128}
                        value={editingProfile.fingerprint.deviceMemory ?? 8}
                        onChange={(e) =>
                          setEditingProfile({
                            ...editingProfile,
                            fingerprint: {
                              ...editingProfile.fingerprint,
                              deviceMemory: parseInt(e.target.value, 10) || 8,
                            },
                          })
                        }
                        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">WebGL Vendor</label>
                      <input
                        type="text"
                        value={editingProfile.fingerprint.webglVendor}
                        onChange={(e) =>
                          setEditingProfile({
                            ...editingProfile,
                            fingerprint: {
                              ...editingProfile.fingerprint,
                              webglVendor: e.target.value,
                            },
                          })
                        }
                        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-zinc-200 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">WebGL Renderer (GPU)</label>
                      <input
                        type="text"
                        value={editingProfile.fingerprint.webglRenderer}
                        onChange={(e) =>
                          setEditingProfile({
                            ...editingProfile,
                            fingerprint: {
                              ...editingProfile.fingerprint,
                              webglRenderer: e.target.value,
                            },
                          })
                        }
                        className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-zinc-200 outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}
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

      {/* Bulk Create Modal */}
      {showBulkCreate && (
        <div
          onClick={() => !bulkBusy && setShowBulkCreate(false)}
          className="fixed inset-0 bg-black/70 backdrop-blur-xs z-50 flex items-center justify-center p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleBulkCreateSubmit}
            className="w-full max-w-md bg-[#121418] border border-zinc-800 rounded-2xl p-5 shadow-2xl space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-amber-400" />
                  Массовое создание профилей
                </h3>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  Каждый профиль получит уникальный отпечаток устройства
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkCreate(false)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="block text-xs text-zinc-400 mb-1">Префикс имени</label>
                <input
                  type="text"
                  value={bulkPrefix}
                  onChange={(e) => setBulkPrefix(e.target.value)}
                  className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Кол-во (до 20)</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={bulkCount}
                  onChange={(e) =>
                    setBulkCount(Math.max(1, Math.min(20, parseInt(e.target.value, 10) || 1)))
                  }
                  className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Метка / тег</label>
                <input
                  type="text"
                  value={bulkTag}
                  onChange={(e) => setBulkTag(e.target.value)}
                  className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Отпечаток ОС</label>
                <select
                  value={bulkOs}
                  onChange={(e) => setBulkOs(e.target.value)}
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
                    onClick={() => setBulkColor(c)}
                    className={`w-6 h-6 rounded-md cursor-pointer transition ${
                      bulkColor === c ? "ring-2 ring-white scale-110" : "opacity-75 hover:opacity-100"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#0c0e11] border border-zinc-800 cursor-pointer">
              <input
                type="checkbox"
                checked={bulkAssignProxies}
                onChange={(e) => setBulkAssignProxies(e.target.checked)}
                className="mt-0.5 accent-[var(--accent)]"
              />
              <span className="text-xs text-zinc-300 leading-relaxed">
                Раздать свободные прокси из менеджера (по одному на профиль) и подстроить часовой пояс, язык, геолокацию и WebRTC под IP
                <span className="block text-[10px] text-zinc-500 mt-0.5">
                  Свободных прокси сейчас:{" "}
                  {
                    proxies.filter(
                      (px) =>
                        px.status !== "error" &&
                        !profiles.some(
                          (p) => p.networkMode === "custom" && p.customProxy.trim() === px.url.trim()
                        )
                    ).length
                  }
                  . Профили без прокси получат режим ZapretOne.
                </span>
              </span>
            </label>

            <div className="pt-1 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowBulkCreate(false)}
                className="px-4 py-2 rounded-lg text-xs text-zinc-300 bg-zinc-800 hover:bg-zinc-700 cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={bulkBusy}
                className="px-5 py-2 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
              >
                {bulkBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Создать {bulkCount} шт.
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Zip Import Modal */}
      {showImportZip && (
        <div
          onClick={() => !zipBusy && setShowImportZip(false)}
          className="fixed inset-0 bg-black/70 backdrop-blur-xs z-50 flex items-center justify-center p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleImportZipSubmit}
            className="w-full max-w-md bg-[#121418] border border-zinc-800 rounded-2xl p-5 shadow-2xl space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Upload className="w-4 h-4 text-sky-400" />
                Импорт профиля из .zip
              </h3>
              <button
                type="button"
                onClick={() => setShowImportZip(false)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Укажите полный путь к файлу бэкапа RocketOne (создаётся кнопкой{" "}
              <Archive className="w-3 h-3 inline -mt-0.5" /> на карточке профиля). Совет: в Проводнике
              зажмите Shift + ПКМ по файлу → «Копировать как путь».
            </p>
            <input
              type="text"
              value={zipImportPath}
              onChange={(e) => setZipImportPath(e.target.value)}
              placeholder="C:\Users\Имя\Desktop\RocketOne_Profile_Аккаунт_20261215_1200.zip"
              className="w-full bg-[#0c0e11] border border-zinc-800 focus:border-[var(--accent)] rounded-lg px-3 py-2 text-xs font-mono text-white outline-none"
              autoFocus
            />
            <div className="pt-1 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowImportZip(false)}
                className="px-4 py-2 rounded-lg text-xs text-zinc-300 bg-zinc-800 hover:bg-zinc-700 cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={zipBusy || !zipImportPath.trim()}
                className="px-5 py-2 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
              >
                {zipBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Импортировать
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Action Synchronizer Modal */}
      {showSyncModal && (
        <div
          onClick={() => setShowSyncModal(false)}
          className="fixed inset-0 bg-black/70 backdrop-blur-xs z-50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#121418] border border-zinc-800 rounded-2xl p-5 shadow-2xl space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Radio className="w-4 h-4 gx-accent-text" />
                  Синхронизатор действий
                </h3>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  Клики и ввод в ведущем профиле повторяются в ведомых с паузой 0.1–0.4 с
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSyncModal(false)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {syncActive ? (
              <div className="space-y-3">
                <div className="px-3 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
                  Синхронизация сейчас активна. Остановите её, чтобы изменить набор профилей.
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await onStopSync();
                        setShowSyncModal(false);
                      } catch (err) {
                        setError(String(err));
                      }
                    }}
                    className="px-5 py-2 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer flex items-center gap-1.5"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    Остановить синхронизацию
                  </button>
                </div>
              </div>
            ) : runningRegularProfiles.length < 2 ? (
              <div className="px-3 py-3 rounded-xl bg-[#0c0e11] border border-zinc-800 text-xs text-zinc-400 leading-relaxed">
                Запустите минимум <b className="text-white">2 профиля</b> (кнопка «Старт» на карточках), затем откройте синхронизатор снова. Сейчас запущено: {runningRegularProfiles.length}.
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Ведущий профиль (где вы действуете)</label>
                  <select
                    value={syncMasterId}
                    onChange={(e) => {
                      const m = e.target.value;
                      setSyncMasterId(m);
                      setSyncSlaveIds((prev) => prev.filter((id) => id !== m));
                    }}
                    className="w-full bg-[#0c0e11] border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white outline-none"
                  >
                    {runningRegularProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-zinc-400 mb-1.5">Ведомые профили (повторяют действия)</label>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {runningRegularProfiles
                      .filter((p) => p.id !== syncMasterId)
                      .map((p) => (
                        <label
                          key={p.id}
                          className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-[#0c0e11] border border-zinc-800 cursor-pointer text-xs text-zinc-200"
                        >
                          <input
                            type="checkbox"
                            checked={syncSlaveIds.includes(p.id)}
                            onChange={(e) =>
                              setSyncSlaveIds((prev) =>
                                e.target.checked
                                  ? [...prev, p.id]
                                  : prev.filter((id) => id !== p.id)
                              )
                            }
                            className="accent-[var(--accent)]"
                          />
                          <span
                            className="w-2.5 h-2.5 rounded-sm"
                            style={{ backgroundColor: p.tagColor }}
                          />
                          {p.name}
                        </label>
                      ))}
                  </div>
                </div>
                <p className="text-[10px] text-zinc-500 leading-relaxed">
                  Переход по ссылкам повторяется кликом — откройте во всех профилях одну и ту же страницу перед стартом.
                </p>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowSyncModal(false)}
                    className="px-4 py-2 rounded-lg text-xs text-zinc-300 bg-zinc-800 hover:bg-zinc-700 cursor-pointer"
                  >
                    Отмена
                  </button>
                  <button
                    type="button"
                    disabled={!syncMasterId || syncSlaveIds.length === 0}
                    onClick={async () => {
                      try {
                        await onStartSync(syncMasterId, syncSlaveIds);
                        setShowSyncModal(false);
                      } catch (err) {
                        setError(String(err));
                      }
                    }}
                    className="px-5 py-2 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    Запустить ({syncSlaveIds.length})
                  </button>
                </div>
              </div>
            )}
          </div>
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
                <label className="px-3 py-2 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer flex items-center gap-1.5">
                  <FileUp className="w-3.5 h-3.5 gx-accent-text" />
                  Загрузить файл
                  <input
                    type="file"
                    accept=".json,.txt"
                    className="hidden"
                    onChange={(e) =>
                      handleLoadCookieFile(e, (text, fileName) => {
                        setCookieText(text);
                        setCookieNotice({
                          kind: "ok",
                          text: `Файл «${fileName}» загружен — нажмите «Импортировать».`,
                        });
                      })
                    }
                  />
                </label>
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
