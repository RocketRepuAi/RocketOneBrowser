import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookmarkPlus,
  Bot,
  Gauge,
  Globe,
  Palette,
  Play,
  Puzzle,
  Search,
  Server,
  Shield,
  Terminal,
  Users,
} from "lucide-react";
import type { AutomationScenario, BrowserProfile } from "../types";
import { DEFAULT_BROWSER_ID } from "../api";

export interface CommandAction {
  id: string;
  label: string;
  subtitle: string;
  group: string;
  icon: "profile" | "zapret" | "automation" | "nav" | "tool";
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  profiles: BrowserProfile[];
  runningIds: string[];
  automations: AutomationScenario[];
  isZapretConnected: boolean;
  onOpenProfile: (id: string) => void;
  onToggleZapret: () => void;
  onRunAutomation: (scenarioId: string) => void;
  onNavigate: (tab: string) => void;
  onImportChromeBookmarks: () => void;
}

export function CommandPalette({
  open,
  onClose,
  profiles,
  runningIds,
  automations,
  isZapretConnected,
  onOpenProfile,
  onToggleZapret,
  onRunAutomation,
  onNavigate,
  onImportChromeBookmarks,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIdx(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const actions = useMemo<CommandAction[]>(() => {
    const list: CommandAction[] = [
      {
        id: "open-default",
        label: "Открыть «Без профиля»",
        subtitle: runningIds.includes(DEFAULT_BROWSER_ID)
          ? "Запущен — переключиться"
          : "Обычный режим браузера",
        group: "Профили",
        icon: "profile",
        run: () => onOpenProfile(DEFAULT_BROWSER_ID),
      },
      ...profiles.map((p) => ({
        id: `prof-${p.id}`,
        label: `Профиль: ${p.name}`,
        subtitle: `${p.tag || "Профиль"} • ${p.fingerprint.osPreset}${
          runningIds.includes(p.id) ? " • запущен" : ""
        }`,
        group: "Профили",
        icon: "profile" as const,
        run: () => onOpenProfile(p.id),
      })),
      {
        id: "toggle-zapret",
        label: isZapretConnected ? "Выключить ZapretOne" : "Включить ZapretOne",
        subtitle: isZapretConnected
          ? "Перевести трафик браузера напрямую"
          : "Активировать встроенный обход блокировок",
        group: "Быстрые действия",
        icon: "zapret",
        run: onToggleZapret,
      },
      {
        id: "import-chrome",
        label: "Импортировать закладки из Chrome / Edge / Brave",
        subtitle: "Добавить закладки на стартовую страницу RocketOne",
        group: "Быстрые действия",
        icon: "tool",
        run: onImportChromeBookmarks,
      },
      ...automations.map((sc) => ({
        id: `auto-${sc.id}`,
        label: `Запустить сценарий: ${sc.name}`,
        subtitle: `Шагов: ${sc.steps.length} • Повторов: ${sc.repeatCount}`,
        group: "Автоматизация",
        icon: "automation" as const,
        run: () => onRunAutomation(sc.id),
      })),
      {
        id: "nav-profiles",
        label: "Раздел: Профили",
        subtitle: "Создание, редактирование, куки, статусы, бэкапы .zip и синхронизатор",
        group: "Навигация",
        icon: "nav",
        run: () => onNavigate("profiles"),
      },
      {
        id: "nav-proxies",
        label: "Раздел: Менеджер прокси",
        subtitle: "Массовый импорт, проверка гео/пинга и контроль уникальности IP",
        group: "Навигация",
        icon: "nav",
        run: () => onNavigate("proxies"),
      },
      {
        id: "nav-automation",
        label: "Раздел: Студия автоматизации",
        subtitle: "Визуальный конструктор, запись макросов, таймер",
        group: "Навигация",
        icon: "nav",
        run: () => onNavigate("automation"),
      },
      {
        id: "nav-extensions",
        label: "Раздел: Расширения в 1 клик",
        subtitle: "uBlock Origin, Dark Reader, переводчик, Cookie-Editor",
        group: "Навигация",
        icon: "nav",
        run: () => onNavigate("extensions"),
      },
      {
        id: "nav-gx",
        label: "Раздел: GX Control (ОЗУ / CPU / Автоусыпление)",
        subtitle: "Лимиты ресурсов и усыпление фоновых профилей",
        group: "Навигация",
        icon: "nav",
        run: () => onNavigate("gx"),
      },
      {
        id: "nav-zapret",
        label: "Раздел: ZapretOne",
        subtitle: "Стратегии и режим обхода блокировок",
        group: "Навигация",
        icon: "nav",
        run: () => onNavigate("zapret"),
      },
      {
        id: "nav-theme",
        label: "Раздел: Темы и фон",
        subtitle: "Акцентный цвет и фоновый пресет",
        group: "Навигация",
        icon: "nav",
        run: () => onNavigate("theme"),
      },
      {
        id: "nav-logs",
        label: "Раздел: Обновления и журнал",
        subtitle: "Проверка версий RocketOne, Camoufox и Zapret",
        group: "Навигация",
        icon: "nav",
        run: () => onNavigate("logs"),
      },
    ];
    return list;
  }, [
    profiles,
    runningIds,
    automations,
    isZapretConnected,
    onOpenProfile,
    onToggleZapret,
    onRunAutomation,
    onNavigate,
    onImportChromeBookmarks,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.subtitle.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!open) return null;

  const renderIcon = (action: CommandAction) => {
    if (action.icon === "profile") return <Globe className="w-4 h-4 gx-accent-text shrink-0" />;
    if (action.icon === "zapret") return <Shield className="w-4 h-4 text-emerald-400 shrink-0" />;
    if (action.icon === "automation") return <Play className="w-4 h-4 text-amber-400 shrink-0" />;
    if (action.icon === "tool") return <BookmarkPlus className="w-4 h-4 text-sky-400 shrink-0" />;
    if (action.id === "nav-profiles") return <Users className="w-4 h-4 text-zinc-400 shrink-0" />;
    if (action.id === "nav-proxies") return <Server className="w-4 h-4 text-zinc-400 shrink-0" />;
    if (action.id === "nav-automation") return <Bot className="w-4 h-4 text-zinc-400 shrink-0" />;
    if (action.id === "nav-extensions") return <Puzzle className="w-4 h-4 text-zinc-400 shrink-0" />;
    if (action.id === "nav-gx") return <Gauge className="w-4 h-4 text-zinc-400 shrink-0" />;
    if (action.id === "nav-theme") return <Palette className="w-4 h-4 text-zinc-400 shrink-0" />;
    return <Terminal className="w-4 h-4 text-zinc-400 shrink-0" />;
  };

  const execute = (action: CommandAction | undefined) => {
    if (!action) return;
    onClose();
    action.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-start justify-center pt-[14vh] px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-[#111419] border border-zinc-700/80 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-zinc-800">
          <Search className="w-4 h-4 text-zinc-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(i + 1, Math.max(filtered.length - 1, 0)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                execute(filtered[selectedIdx]);
              }
            }}
            placeholder="Поиск профиля, команды, сценария или раздела…"
            className="w-full bg-transparent text-sm text-white placeholder-zinc-500 outline-none"
          />
          <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 border border-zinc-700">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto py-1.5">
          {filtered.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-zinc-500">
              Ничего не найдено по запросу «{query}»
            </div>
          ) : (
            filtered.map((action, idx) => (
              <button
                key={action.id}
                type="button"
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => execute(action)}
                className={`w-full px-4 py-2.5 flex items-center gap-3 text-left transition cursor-pointer ${
                  idx === selectedIdx ? "bg-zinc-800/90" : "hover:bg-zinc-800/40"
                }`}
              >
                {renderIcon(action)}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-zinc-100 truncate">
                    {action.label}
                  </div>
                  <div className="text-[11px] text-zinc-400 truncate">
                    {action.subtitle}
                  </div>
                </div>
                <span className="text-[10px] text-zinc-500 shrink-0">
                  {action.group}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
