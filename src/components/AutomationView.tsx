import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  Download,
  Globe,
  Hourglass,
  Keyboard,
  MousePointerClick,
  Play,
  Plus,
  Save,
  ScrollText,
  Square,
  Trash2,
  Type,
  Upload,
  Workflow,
  X,
  XCircle,
} from "lucide-react";
import { DEFAULT_BROWSER_ID } from "../api";
import type {
  AutomationProgress,
  AutomationScenario,
  AutomationStep,
  AutomationStepKind,
  BrowserProfile,
} from "../types";

interface AutomationViewProps {
  scenarios: AutomationScenario[];
  profiles: BrowserProfile[];
  runningProfileIds: string[];
  progress: AutomationProgress | null;
  recordingScenarioId: string | null;
  recordedCount: number;
  onSave: (scenario: AutomationScenario) => Promise<void>;
  onDelete: (scenarioId: string) => Promise<void>;
  onRun: (scenarioId: string) => Promise<void>;
  onCancel: () => Promise<void>;
  onStartRecording: (scenario: AutomationScenario) => Promise<void>;
  onStopRecording: () => Promise<void>;
  onLaunchProfile: (profileId: string) => Promise<void>;
}

const STEP_META: Record<
  AutomationStepKind,
  { label: string; short: string; color: string; icon: typeof Globe }
> = {
  goto: {
    label: "Открыть URL",
    short: "URL",
    color: "text-sky-400 bg-sky-500/15 border-sky-500/30",
    icon: Globe,
  },
  wait: {
    label: "Пауза",
    short: "Пауза",
    color: "text-amber-400 bg-amber-500/15 border-amber-500/30",
    icon: Clock,
  },
  waitRandom: {
    label: "Случайная пауза",
    short: "Рандом пауза",
    color: "text-amber-300 bg-amber-500/15 border-amber-400/30",
    icon: Clock,
  },
  humanScroll: {
    label: "Плавное чтение",
    short: "Чтение",
    color: "text-teal-300 bg-teal-500/15 border-teal-500/30",
    icon: ScrollText,
  },
  clickRandomLink: {
    label: "Случайная ссылка",
    short: "Ссылка",
    color: "text-lime-300 bg-lime-500/15 border-lime-500/30",
    icon: MousePointerClick,
  },
  waitFor: {
    label: "Ждать элемент",
    short: "Ждать",
    color: "text-violet-400 bg-violet-500/15 border-violet-500/30",
    icon: Hourglass,
  },
  click: {
    label: "Кликнуть",
    short: "Клик",
    color: "text-emerald-400 bg-emerald-500/15 border-emerald-500/30",
    icon: MousePointerClick,
  },
  type: {
    label: "Ввести текст",
    short: "Текст",
    color: "text-cyan-400 bg-cyan-500/15 border-cyan-500/30",
    icon: Type,
  },
  scroll: {
    label: "Прокрутить",
    short: "Скролл",
    color: "text-indigo-400 bg-indigo-500/15 border-indigo-500/30",
    icon: ScrollText,
  },
  key: {
    label: "Нажать клавишу",
    short: "Клавиша",
    color: "text-pink-400 bg-pink-500/15 border-pink-500/30",
    icon: Keyboard,
  },
};

const STEP_KINDS: AutomationStepKind[] = [
  "goto",
  "wait",
  "waitRandom",
  "humanScroll",
  "clickRandomLink",
  "waitFor",
  "click",
  "type",
  "scroll",
  "key",
];

function formatStepSummary(step: AutomationStep): string {
  switch (step.kind) {
    case "goto":
      return step.url.trim() ? step.url.trim() : "Укажите адрес сайта";
    case "wait":
      return `${step.ms} мс (${(step.ms / 1000).toFixed(1)} сек)`;
    case "waitRandom": {
      const a = Math.round((step.minMs ?? 3000) / 1000);
      const b = Math.round((step.maxMs ?? 8000) / 1000);
      return `${a}–${Math.max(a, b)} сек (случайно)`;
    }
    case "humanScroll": {
      const a = Math.round((step.minMs ?? 15000) / 1000);
      const b = Math.round((step.maxMs ?? 28000) / 1000);
      return `Плавный скролл ${a}–${Math.max(a, b)} сек`;
    }
    case "clickRandomLink":
      return step.allowExternal
        ? "Переход по случайной ссылке выдачи (внешней)"
        : "Переход по случайной внутренней ссылке";
    case "waitFor":
      return step.selector.trim()
        ? `«${step.selector.trim()}»`
        : "Укажите элемент";
    case "click":
      return step.selector.trim()
        ? `«${step.selector.trim()}»`
        : "Укажите кнопку или селектор";
    case "type": {
      const txt = step.text.trim();
      const target = step.selector.trim();
      if (txt && target) {
        return `«${txt.slice(0, 26)}${txt.length > 26 ? "…" : ""}» → ${target}`;
      }
      return target || "Укажите поле и текст";
    }
    case "scroll":
      if (step.scrollMode === "up") return `Вверх на ${step.pixels} px`;
      if (step.scrollMode === "bottom") return "В самый низ страницы";
      if (step.scrollMode === "top") return "В самый верх страницы";
      if (step.scrollMode === "toElement")
        return `До элемента ${step.selector.trim() || "…"}`;
      return `Вниз на ${step.pixels} px`;
    case "key":
      return step.key === " " ? "Space" : step.key || "Enter";
    default:
      return step.kind;
  }
}

function createEmptyStep(kind: AutomationStepKind): AutomationStep {
  return {
    id: `st_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
    kind,
    label: "",
    url: kind === "goto" ? "https://" : "",
    selector: "",
    matchBy: kind === "click" || kind === "waitFor" ? "text" : "css",
    text: "",
    clearFirst: true,
    pressEnter: false,
    humanType: kind === "type",
    allowExternal: false,
    ms: 1500,
    minMs: kind === "humanScroll" ? 15000 : 3000,
    maxMs: kind === "humanScroll" ? 28000 : 8000,
    timeoutMs: 8000,
    scrollMode: "down",
    pixels: 500,
    key: "Enter",
  };
}

function createEmptyScenario(): AutomationScenario {
  return {
    id: `auto_${Date.now()}`,
    name: "Новый сценарий",
    description: "",
    targetProfileId: DEFAULT_BROWSER_ID,
    repeatCount: 1,
    steps: [createEmptyStep("goto"), createEmptyStep("wait")],
    updatedAt: "",
  };
}

function createWarmupScenario(): AutomationScenario {
  const mk = (
    kind: AutomationStepKind,
    patch: Partial<AutomationStep> = {}
  ): AutomationStep => ({
    ...createEmptyStep(kind),
    ...patch,
  });
  return {
    id: `auto_warmup_${Date.now()}`,
    name: "Прогрев профиля (через поиск)",
    description:
      "Естественный прогрев: ввод запроса по буквам в поиске, переход на случайный сайт из выдачи, плавное чтение и внутренние переходы (~4–6 мин)",
    targetProfileId: DEFAULT_BROWSER_ID,
    targetProfileIds: [],
    variablesCsv: [
      "wikipedia solar system",
      "bbc technology news",
      "weather forecast today",
      "best coffee brewing methods",
      "github trending projects",
      "national parks travel guide",
    ].join("\n"),
    scheduleEnabled: false,
    scheduleMinutes: 360,
    repeatCount: 4,
    steps: [
      mk("goto", { url: "https://duckduckgo.com" }),
      mk("waitRandom", { minMs: 2000, maxMs: 4000 }),
      mk("type", {
        matchBy: "css",
        selector: "input[name='q'], textarea[name='q']",
        text: "{{text}}",
        clearFirst: true,
        pressEnter: true,
        humanType: true,
      }),
      mk("waitRandom", { minMs: 3000, maxMs: 5000 }),
      mk("humanScroll", { minMs: 4000, maxMs: 8000 }),
      mk("clickRandomLink", { allowExternal: true }),
      mk("waitRandom", { minMs: 3000, maxMs: 6000 }),
      mk("humanScroll", { minMs: 15000, maxMs: 28000 }),
      mk("clickRandomLink", { allowExternal: false }),
      mk("waitRandom", { minMs: 2000, maxMs: 5000 }),
      mk("humanScroll", { minMs: 12000, maxMs: 22000 }),
      mk("waitRandom", { minMs: 3000, maxMs: 7000 }),
    ],
    updatedAt: "",
  };
}

export function AutomationView({
  scenarios,
  profiles,
  runningProfileIds,
  progress,
  recordingScenarioId,
  recordedCount,
  onSave,
  onDelete,
  onRun,
  onCancel,
  onStartRecording,
  onStopRecording,
  onLaunchProfile,
}: AutomationViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(
    scenarios[0]?.id ?? null
  );
  const [draft, setDraft] = useState<AutomationScenario | null>(
    scenarios[0] ? structuredClone(scenarios[0]) : null
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);

  // Keep draft synced when scenarios change externally (e.g., Macro Recorder appended steps!)
  useEffect(() => {
    if (!selectedId && scenarios.length > 0) {
      setSelectedId(scenarios[0].id);
      setDraft(structuredClone(scenarios[0]));
      setDirty(false);
      return;
    }
    if (selectedId) {
      const latest = scenarios.find((s) => s.id === selectedId);
      if (!latest) {
        const next = scenarios[0] ?? null;
        setSelectedId(next?.id ?? null);
        setDraft(next ? structuredClone(next) : null);
        setDirty(false);
      } else if (!dirty) {
        setDraft(structuredClone(latest));
      }
    }
  }, [scenarios, selectedId, dirty]);

  const isRunning = Boolean(progress?.running);
  const isThisRunning = isRunning && progress?.scenarioId === draft?.id;
  const isThisRecording = Boolean(
    draft && recordingScenarioId === draft.id
  );

  const targetIsOpen = useMemo(() => {
    if (!draft) return false;
    const pid = draft.targetProfileId || DEFAULT_BROWSER_ID;
    return runningProfileIds.includes(pid);
  }, [draft, runningProfileIds]);

  const latestStepStatusByIdx = useMemo(() => {
    const map = new Map<number, "running" | "ok" | "error">();
    if (!draft || !progress || progress.scenarioId !== draft.id) return map;
    for (const log of progress.stepLogs ?? []) {
      if (log.status === "ok" || log.status === "error" || log.status === "running") {
        map.set(log.stepIndex, log.status);
      }
    }
    return map;
  }, [draft, progress]);

  const selectScenario = (sc: AutomationScenario) => {
    setSelectedId(sc.id);
    setDraft(structuredClone(sc));
    setDirty(false);
    setErrorMsg(null);
    setConfirmDeleteId(null);
  };

  const handleNewScenario = async () => {
    const fresh = createEmptyScenario();
    setErrorMsg(null);
    await onSave(fresh);
    setSelectedId(fresh.id);
    setDraft(structuredClone(fresh));
    setDirty(false);
  };

  const updateDraft = (patch: Partial<AutomationScenario>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    setDirty(true);
  };

  const updateStep = (idx: number, patch: Partial<AutomationStep>) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const steps = [...prev.steps];
      steps[idx] = { ...steps[idx], ...patch };
      return { ...prev, steps };
    });
    setDirty(true);
  };

  const addStep = (kind: AutomationStepKind) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return { ...prev, steps: [...prev.steps, createEmptyStep(kind)] };
    });
    setDirty(true);
  };

  const moveStep = (idx: number, delta: -1 | 1) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const target = idx + delta;
      if (target < 0 || target >= prev.steps.length) return prev;
      const steps = [...prev.steps];
      [steps[idx], steps[target]] = [steps[target], steps[idx]];
      return { ...prev, steps };
    });
    setDirty(true);
  };

  const duplicateStep = (idx: number) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const copy: AutomationStep = {
        ...structuredClone(prev.steps[idx]),
        id: `st_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      };
      const steps = [...prev.steps];
      steps.splice(idx + 1, 0, copy);
      return { ...prev, steps };
    });
    setDirty(true);
  };

  const removeStep = (idx: number) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return { ...prev, steps: prev.steps.filter((_, i) => i !== idx) };
    });
    setDirty(true);
  };

  const handleSave = async () => {
    if (!draft) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await onSave(draft);
      setDirty(false);
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleRun = async () => {
    if (!draft) return;
    setErrorMsg(null);
    try {
      if (dirty) {
        await onSave(draft);
        setDirty(false);
      }
      await onRun(draft.id);
    } catch (e) {
      setErrorMsg(String(e));
    }
  };

  const handleToggleRecord = async () => {
    if (!draft) return;
    setErrorMsg(null);
    try {
      if (isThisRecording) {
        await onStopRecording();
      } else {
        if (dirty) {
          await onSave(draft);
          setDirty(false);
        }
        await onStartRecording(draft);
      }
    } catch (e) {
      setErrorMsg(String(e));
    }
  };

  const handleExportJson = async () => {
    if (!draft) return;
    const json = JSON.stringify(draft, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 2000);
    } catch {
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${draft.name || "scenario"}.json`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  const handleImportSubmit = async () => {
    setImportError(null);
    try {
      const parsed = JSON.parse(importText);
      const rawSteps = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.steps)
        ? parsed.steps
        : null;
      if (!rawSteps || rawSteps.length === 0) {
        setImportError(
          "JSON должен содержать поле steps (массив шагов) или сам быть массивом шагов"
        );
        return;
      }
      const normalizedSteps: AutomationStep[] = rawSteps.map(
        (s: Partial<AutomationStep>, i: number) => {
          const kind = (s.kind || "wait") as AutomationStepKind;
          return {
            ...createEmptyStep(STEP_KINDS.includes(kind) ? kind : "wait"),
            ...s,
            id: `st_${Date.now()}_${i}`,
          };
        }
      );
      const imported: AutomationScenario = {
        id: `auto_${Date.now()}`,
        name:
          (!Array.isArray(parsed) &&
            typeof parsed.name === "string" &&
            parsed.name.trim()) ||
          "Импортированный сценарий",
        description:
          (!Array.isArray(parsed) &&
            typeof parsed.description === "string" &&
            parsed.description) ||
          "",
        targetProfileId: DEFAULT_BROWSER_ID,
        repeatCount:
          !Array.isArray(parsed) && typeof parsed.repeatCount === "number"
            ? Math.max(1, Math.min(100, parsed.repeatCount))
            : 1,
        steps: normalizedSteps,
        updatedAt: "",
      };
      await onSave(imported);
      setSelectedId(imported.id);
      setDraft(structuredClone(imported));
      setDirty(false);
      setImportText("");
      setShowImport(false);
    } catch (e) {
      setImportError(`Ошибка разбора JSON: ${String(e)}`);
    }
  };

  const profileLabel = (pid: string) => {
    if (!pid || pid === DEFAULT_BROWSER_ID) return "Без профиля";
    return profiles.find((p) => p.id === pid)?.name ?? "Удалённый профиль";
  };

  return (
    <div className="h-full flex overflow-hidden">
      {/* Left sidebar: scenarios list */}
      <aside className="w-64 shrink-0 border-r border-zinc-800/80 bg-[#0b0d10]/90 flex flex-col">
        <div className="p-3.5 border-b border-zinc-800/80 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Workflow className="w-4 h-4 gx-accent-text shrink-0" />
            <span className="text-xs font-semibold text-zinc-100 truncate">
              Сценарии ({scenarios.length})
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setImportError(null);
                setShowImport(true);
              }}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
              title="Импорт сценария из JSON"
            >
              <Upload className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={async () => {
                const sc = createWarmupScenario();
                await onSave(sc);
                selectScenario(sc);
              }}
              className="px-2 py-1 rounded-lg text-[10px] font-semibold bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/30 text-teal-300 transition cursor-pointer whitespace-nowrap shrink-0"
              title="Создать готовый шаблон «Прогрев профиля (нагул кук)» (~3–5 мин)"
            >
              + Прогрев
            </button>
            <button
              type="button"
              onClick={handleNewScenario}
              className="p-1.5 rounded-lg gx-accent-bg text-white hover:opacity-90 transition cursor-pointer"
              title="Создать новый сценарий"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {scenarios.length === 0 ? (
            <div className="text-center py-8 px-3 text-xs text-zinc-500">
              Пока нет сценариев. Нажмите «+», чтобы создать первый.
            </div>
          ) : (
            scenarios.map((sc) => {
              const active = sc.id === selectedId;
              const runningThis = isRunning && progress?.scenarioId === sc.id;
              const recThis = recordingScenarioId === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => selectScenario(sc)}
                  className={`w-full text-left p-2.5 rounded-xl border transition cursor-pointer ${
                    active
                      ? "gx-accent-soft gx-accent-border"
                      : "bg-[#111318]/80 border-zinc-800/70 hover:border-zinc-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-100 truncate">
                      {sc.name}
                    </span>
                    {recThis ? (
                      <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
                    ) : runningThis ? (
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                    ) : null}
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-zinc-500">
                    <span>{sc.steps.length} шагов</span>
                    <span className="truncate max-w-[115px]">
                      {profileLabel(sc.targetProfileId)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Main editor pane */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {!draft ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-zinc-500">
            <Workflow className="w-10 h-10 opacity-40" />
            <div className="text-sm text-zinc-400">
              Выберите сценарий слева или создайте новый
            </div>
            <button
              type="button"
              onClick={handleNewScenario}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-white gx-accent-bg cursor-pointer flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              Новый сценарий
            </button>
          </div>
        ) : (
          <>
            {/* Top toolbar */}
            <div className="p-4 border-b border-zinc-800/80 bg-[#0d0f13]/90 space-y-3 shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex-1 min-w-[220px] space-y-1">
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) => updateDraft({ name: e.target.value })}
                    placeholder="Название сценария"
                    className="w-full bg-transparent text-base font-bold text-white outline-none border-b border-transparent focus:border-zinc-700 pb-0.5"
                  />
                  <input
                    type="text"
                    value={draft.description}
                    onChange={(e) => updateDraft({ description: e.target.value })}
                    placeholder="Краткое описание (необязательно)..."
                    className="w-full bg-transparent text-xs text-zinc-400 outline-none"
                  />
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-300 bg-zinc-900 border border-zinc-800 hover:border-zinc-700 flex items-center gap-1.5 transition cursor-pointer"
                    title="Скопировать JSON сценария в буфер обмена"
                  >
                    {copiedJson ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        Скопировано
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        JSON
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={saving || !dirty}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                      dirty
                        ? "bg-zinc-100 text-zinc-950 hover:bg-white"
                        : "bg-zinc-900 text-zinc-500 border border-zinc-800 cursor-default"
                    }`}
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? "Сохранение…" : dirty ? "Сохранить" : "Сохранено"}
                  </button>

                  {confirmDeleteId === draft.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={async () => {
                          await onDelete(draft.id);
                          setConfirmDeleteId(null);
                        }}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-500 cursor-pointer"
                      >
                        Удалить?
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-white bg-zinc-900 border border-zinc-800 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(draft.id)}
                      className="p-1.5 rounded-lg text-zinc-400 hover:text-red-400 bg-zinc-900 border border-zinc-800 hover:border-red-500/40 transition cursor-pointer"
                      title="Удалить сценарий"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {/* Stage 2: Macro Recorder button */}
                  <button
                    type="button"
                    onClick={handleToggleRecord}
                    disabled={isRunning}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40 ${
                      isThisRecording
                        ? "bg-red-600 text-white hover:bg-red-500"
                        : "bg-red-500/15 text-red-300 border border-red-500/35 hover:bg-red-500/25"
                    }`}
                    title="Записать ваши клики, ввод текста, переходы и прокрутку прямо со страницы браузера (горячая клавиша F8)"
                  >
                    <Circle
                      className={`w-3 h-3 fill-current ${
                        isThisRecording ? "animate-pulse" : ""
                      }`}
                    />
                    {isThisRecording
                      ? `Стоп записи · ${recordedCount} ш. (F8)`
                      : "Записать (F8)"}
                  </button>

                  {isThisRunning ? (
                    <button
                      type="button"
                      onClick={onCancel}
                      className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-500 text-white flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      Стоп (F8)
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleRun}
                      disabled={
                        isRunning ||
                        Boolean(recordingScenarioId) ||
                        draft.steps.length === 0
                      }
                      className="px-4 py-1.5 rounded-lg text-xs font-semibold gx-accent-bg text-white hover:opacity-90 disabled:opacity-40 flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Запустить
                    </button>
                  )}
                </div>
              </div>

              {/* Execution settings row */}
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <span className="text-zinc-500">Профиль:</span>
                  <select
                    value={draft.targetProfileId || DEFAULT_BROWSER_ID}
                    onChange={(e) =>
                      updateDraft({ targetProfileId: e.target.value })
                    }
                    className="bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1 text-xs text-zinc-200 outline-none focus:border-zinc-600"
                  >
                    <option value={DEFAULT_BROWSER_ID}>
                      {runningProfileIds.includes(DEFAULT_BROWSER_ID)
                        ? "● "
                        : "○ "}
                      Без профиля (основной)
                    </option>
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {runningProfileIds.includes(p.id) ? "● " : "○ "}
                        {p.name}
                      </option>
                    ))}
                  </select>
                  {!targetIsOpen && (
                    <button
                      type="button"
                      onClick={() =>
                        onLaunchProfile(
                          draft.targetProfileId || DEFAULT_BROWSER_ID
                        )
                      }
                      className="px-2.5 py-1 rounded-lg text-[11px] font-medium gx-accent-soft gx-accent-text border gx-accent-border hover:opacity-90 cursor-pointer"
                    >
                      Открыть профиль
                    </button>
                  )}
                  {targetIsOpen && (
                    <span className="text-[11px] text-emerald-400">
                      Профиль активен
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 ml-auto">
                  <label className="flex items-center gap-1.5 text-zinc-400 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.scheduleEnabled)}
                      onChange={(e) =>
                        updateDraft({
                          scheduleEnabled: e.target.checked,
                          scheduleMinutes: draft.scheduleMinutes || 60,
                        })
                      }
                      className="accent-[var(--accent)] cursor-pointer"
                    />
                    <span>Таймер</span>
                  </label>
                  {draft.scheduleEnabled && (
                    <select
                      value={draft.scheduleMinutes || 60}
                      onChange={(e) =>
                        updateDraft({ scheduleMinutes: Number(e.target.value) || 60 })
                      }
                      className="bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1 text-[11px] text-zinc-200 outline-none"
                    >
                      <option value={15}>каждые 15 мин</option>
                      <option value={30}>каждые 30 мин</option>
                      <option value={60}>каждый 1 час</option>
                      <option value={120}>каждые 2 часа</option>
                      <option value={360}>каждые 6 часов</option>
                    </select>
                  )}

                  <span className="text-zinc-500 ml-1">Повторов:</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={draft.repeatCount}
                    onChange={(e) =>
                      updateDraft({
                        repeatCount: Math.max(
                          1,
                          Math.min(100, Number(e.target.value) || 1)
                        ),
                      })
                    }
                    className="w-16 bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1 text-xs text-zinc-200 text-center outline-none focus:border-zinc-600"
                  />
                </div>
              </div>

              {/* Batch profiles & CSV/TXT variables (collapsible) */}
              <details className="rounded-xl bg-[#0e1116] border border-zinc-800/80 px-3.5 py-2 text-xs">
                <summary className="cursor-pointer select-none text-zinc-300 font-medium flex items-center justify-between">
                  <span>
                    Пакетный запуск и переменные CSV/TXT
                    {(draft.targetProfileIds?.length || 0) > 0 && (
                      <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded gx-accent-soft gx-accent-text">
                        Профилей: {draft.targetProfileIds?.length}
                      </span>
                    )}
                    {draft.variablesCsv?.trim() && (
                      <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-emerald-950/60 text-emerald-300">
                        CSV активен
                      </span>
                    )}
                  </span>
                </summary>
                <div className="mt-3 space-y-3 pt-2 border-t border-zinc-800/70">
                  <div>
                    <div className="text-[11px] text-zinc-400 mb-1.5">
                      Пакетный запуск сразу на нескольких профилях (если пусто — используется один выбранный профиль выше):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { id: DEFAULT_BROWSER_ID, name: "Без профиля" },
                        ...profiles.map((p) => ({ id: p.id, name: p.name })),
                      ].map((item) => {
                        const selected = (draft.targetProfileIds || []).includes(item.id);
                        const isOpen = runningProfileIds.includes(item.id);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              const prev = draft.targetProfileIds || [];
                              const next = selected
                                ? prev.filter((x) => x !== item.id)
                                : [...prev, item.id];
                              updateDraft({ targetProfileIds: next });
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[11px] border transition cursor-pointer ${
                              selected
                                ? "gx-accent-soft gx-accent-text gx-accent-border font-semibold"
                                : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {isOpen ? "● " : "○ "}
                            {item.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-zinc-400 mb-1">
                      Список переменных (CSV с заголовком или по 1 значению на строку) — подставляется в шаги как{" "}
                      <code className="text-zinc-200">{"{{url}}"}</code>,{" "}
                      <code className="text-zinc-200">{"{{text}}"}</code>,{" "}
                      <code className="text-zinc-200">{"{{value}}"}</code>,{" "}
                      <code className="text-zinc-200">{"{{profile}}"}</code>:
                    </div>
                    <textarea
                      rows={3}
                      value={draft.variablesCsv || ""}
                      onChange={(e) => updateDraft({ variablesCsv: e.target.value })}
                      placeholder={"url,text\nhttps://youtube.com,привет\nhttps://github.com,rocketone"}
                      className="w-full bg-[#0a0c0f] border border-zinc-800 focus:border-[var(--accent)] rounded-lg p-2.5 text-[11px] font-mono text-zinc-200 outline-none resize-none"
                    />
                  </div>
                </div>
              </details>

              {errorMsg && (
                <div className="px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center justify-between gap-2">
                  <span>{errorMsg}</span>
                  <button
                    type="button"
                    onClick={() => setErrorMsg(null)}
                    className="text-red-400 hover:text-red-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Live progress + detailed per-step execution report */}
              {progress && progress.scenarioId === draft.id && (
                <div
                  className={`px-3.5 py-2.5 rounded-xl border text-xs flex flex-col gap-2 ${
                    progress.status === "running"
                      ? "gx-accent-soft gx-accent-border text-zinc-100"
                      : progress.status === "done"
                      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
                      : progress.status === "cancelled"
                      ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
                      : "bg-red-500/10 border-red-500/30 text-red-200"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">
                      {progress.status === "running"
                        ? `Повтор ${progress.currentRepeat}/${progress.totalRepeats} · Шаг ${progress.currentStepIndex + 1}/${progress.totalSteps}: ${progress.stepLabel}`
                        : progress.message}
                    </span>
                    {progress.status === "running" && (
                      <span className="text-[11px] opacity-80">
                        Выполняется…
                      </span>
                    )}
                  </div>
                  {progress.status === "running" && progress.totalSteps > 0 && (
                    <div className="h-1.5 rounded-full bg-zinc-900/80 overflow-hidden">
                      <div
                        className="h-full gx-accent-bg transition-all duration-300"
                        style={{
                          width: `${Math.round(
                            ((progress.currentStepIndex + 1) /
                              progress.totalSteps) *
                              100
                          )}%`,
                        }}
                      />
                    </div>
                  )}
                  {progress.stepLogs && progress.stepLogs.length > 0 && (
                    <div className="max-h-28 overflow-y-auto space-y-1 pt-1 border-t border-white/10">
                      {progress.stepLogs.map((log, i) => (
                        <div
                          key={`${log.repeat}_${log.stepIndex}_${i}`}
                          className="flex items-center justify-between gap-2 text-[11px] leading-snug"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            {log.status === "ok" ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            ) : log.status === "error" ? (
                              <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                            ) : (
                              <span className="w-2 h-2 rounded-full gx-accent-bg animate-pulse shrink-0 mx-0.5" />
                            )}
                            <span className="font-medium text-zinc-100 truncate">
                              #{log.stepIndex + 1} {log.stepLabel}
                            </span>
                            <span className="text-zinc-400 truncate">
                              — {log.detail}
                            </span>
                          </div>
                          {log.durationMs > 0 && (
                            <span className="text-zinc-500 font-mono shrink-0">
                              {log.durationMs} мс
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Steps canvas */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {draft.steps.length === 0 ? (
                <div className="border border-dashed border-zinc-800 rounded-2xl p-8 text-center text-xs text-zinc-500 space-y-1">
                  <div>В сценарии пока нет шагов.</div>
                  <div>
                    Нажмите «Записать» сверху, чтобы записать действия прямо на сайте, или добавьте блок ниже.
                  </div>
                </div>
              ) : (
                draft.steps.map((step, idx) => {
                  const kind = (
                    STEP_KINDS.includes(step.kind as AutomationStepKind)
                      ? step.kind
                      : "wait"
                  ) as AutomationStepKind;
                  const meta = STEP_META[kind];
                  const Icon = meta.icon;
                  const stepStatus = latestStepStatusByIdx.get(idx);
                  const isActiveStep =
                    isThisRunning && progress?.currentStepIndex === idx;

                  return (
                    <div
                      key={step.id}
                      className={`rounded-xl border p-3 transition ${
                        isActiveStep
                          ? "gx-accent-soft gx-accent-border shadow-lg"
                          : stepStatus === "error"
                          ? "bg-red-950/20 border-red-500/40"
                          : "bg-[#111318]/90 border-zinc-800/80 hover:border-zinc-700/80"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-2.5">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span className="w-5 h-5 rounded-md bg-zinc-900 border border-zinc-800 text-[11px] font-mono text-zinc-400 flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold flex items-center gap-1 shrink-0 ${meta.color}`}
                          >
                            <Icon className="w-3 h-3" />
                            {meta.label}
                          </span>

                          {/* Dynamic live summary that always updates when parameters change */}
                          <span className="text-xs font-medium text-zinc-200 truncate">
                            {formatStepSummary(step)}
                          </span>

                          {stepStatus === "ok" && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          )}
                          {stepStatus === "error" && (
                            <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                          )}

                          <input
                            type="text"
                            value={step.label}
                            onChange={(e) =>
                              updateStep(idx, { label: e.target.value })
                            }
                            placeholder="Заметка..."
                            className="ml-auto bg-zinc-950/50 border border-zinc-800/60 focus:border-zinc-600 rounded-md px-2 py-0.5 text-[11px] text-zinc-300 placeholder:text-zinc-600 outline-none w-36 shrink-0"
                          />
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => moveStep(idx, -1)}
                            disabled={idx === 0}
                            className="p-1 rounded text-zinc-500 hover:text-zinc-200 disabled:opacity-25 cursor-pointer"
                            title="Выше"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveStep(idx, 1)}
                            disabled={idx === draft.steps.length - 1}
                            className="p-1 rounded text-zinc-500 hover:text-zinc-200 disabled:opacity-25 cursor-pointer"
                            title="Ниже"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => duplicateStep(idx)}
                            className="p-1 rounded text-zinc-500 hover:text-zinc-200 cursor-pointer"
                            title="Дублировать шаг"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeStep(idx)}
                            className="p-1 rounded text-zinc-500 hover:text-red-400 cursor-pointer"
                            title="Удалить шаг"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Step-specific fields */}
                      {kind === "goto" && (
                        <input
                          type="text"
                          value={step.url}
                          onChange={(e) =>
                            updateStep(idx, { url: e.target.value })
                          }
                          placeholder="https://example.com"
                          className="w-full bg-zinc-950/90 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-zinc-600 font-mono"
                        />
                      )}

                      {kind === "wait" && (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-zinc-400">
                            Задержка (мс):
                          </span>
                          <input
                            type="number"
                            min={50}
                            max={120000}
                            step={100}
                            value={step.ms}
                            onChange={(e) =>
                              updateStep(idx, {
                                ms: Math.max(50, Number(e.target.value) || 500),
                              })
                            }
                            className="w-24 bg-zinc-950/90 border border-zinc-800 rounded-lg px-2.5 py-1 text-xs text-zinc-100 outline-none focus:border-zinc-600"
                          />
                          {[500, 1500, 3000, 5000].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => updateStep(idx, { ms: preset })}
                              className="px-2 py-1 rounded-md text-[11px] bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
                            >
                              {preset / 1000}с
                            </button>
                          ))}
                        </div>
                      )}

                      {(kind === "waitRandom" || kind === "humanScroll") && (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-zinc-500">
                            {kind === "humanScroll"
                              ? "Длительность чтения:"
                              : "Случайная пауза:"}
                          </span>
                          <span className="text-zinc-400">от</span>
                          <input
                            type="number"
                            min={1}
                            max={120}
                            value={Math.round((step.minMs ?? (kind === "humanScroll" ? 15000 : 3000)) / 1000)}
                            onChange={(e) => {
                              const sec = Math.max(1, Math.min(120, Number(e.target.value) || 3));
                              const minMs = sec * 1000;
                              updateStep(idx, {
                                minMs,
                                maxMs: Math.max(minMs, step.maxMs ?? minMs),
                              });
                            }}
                            className="w-16 bg-zinc-950/90 border border-zinc-800 rounded-lg px-2 py-1 text-xs text-zinc-100 text-center outline-none"
                          />
                          <span className="text-zinc-400">до</span>
                          <input
                            type="number"
                            min={1}
                            max={120}
                            value={Math.round((step.maxMs ?? (kind === "humanScroll" ? 28000 : 8000)) / 1000)}
                            onChange={(e) => {
                              const sec = Math.max(1, Math.min(120, Number(e.target.value) || 8));
                              const maxMs = sec * 1000;
                              updateStep(idx, {
                                maxMs: Math.max(maxMs, step.minMs ?? 1000),
                              });
                            }}
                            className="w-16 bg-zinc-950/90 border border-zinc-800 rounded-lg px-2 py-1 text-xs text-zinc-100 text-center outline-none"
                          />
                          <span className="text-zinc-500">сек</span>
                        </div>
                      )}

                      {kind === "clickRandomLink" && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                          <span>
                            {step.allowExternal
                              ? "Выбирает случайный результат из выдачи поиска (или внешнюю ссылку) и переходит по нему."
                              : "Выбирает случайную видимую внутреннюю ссылку на текущем сайте (игнорируя кнопки входа/выхода)."}
                          </span>
                          <label className="flex items-center gap-1.5 text-zinc-300 cursor-pointer shrink-0">
                            <input
                              type="checkbox"
                              checked={Boolean(step.allowExternal)}
                              onChange={(e) =>
                                updateStep(idx, {
                                  allowExternal: e.target.checked,
                                })
                              }
                              className="accent-[var(--accent)] cursor-pointer"
                            />
                            Внешние ссылки (поисковая выдача)
                          </label>
                        </div>
                      )}

                      {(kind === "click" || kind === "waitFor") && (
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={step.matchBy}
                            onChange={(e) =>
                              updateStep(idx, { matchBy: e.target.value })
                            }
                            className="bg-zinc-950/90 border border-zinc-800 rounded-lg px-2 py-1.5 text-xs text-zinc-200 outline-none"
                          >
                            <option value="text">По тексту / кнопке</option>
                            <option value="css">CSS-селектор</option>
                          </select>
                          <input
                            type="text"
                            value={step.selector}
                            onChange={(e) =>
                              updateStep(idx, { selector: e.target.value })
                            }
                            placeholder={
                              step.matchBy === "text"
                                ? "Например: Войти, Далее, Сохранить"
                                : "Например: button.submit, #login-btn"
                            }
                            className="flex-1 min-w-[200px] bg-zinc-950/90 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-zinc-600"
                          />
                          {kind === "waitFor" && (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] text-zinc-500">
                                Таймаут:
                              </span>
                              <input
                                type="number"
                                min={1000}
                                max={30000}
                                step={1000}
                                value={step.timeoutMs}
                                onChange={(e) =>
                                  updateStep(idx, {
                                    timeoutMs: Math.max(
                                      1000,
                                      Number(e.target.value) || 8000
                                    ),
                                  })
                                }
                                className="w-20 bg-zinc-950/90 border border-zinc-800 rounded-lg px-2 py-1 text-xs text-zinc-200 outline-none"
                              />
                              <span className="text-[11px] text-zinc-500">
                                мс
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {kind === "type" && (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={step.matchBy}
                              onChange={(e) =>
                                updateStep(idx, { matchBy: e.target.value })
                              }
                              className="bg-zinc-950/90 border border-zinc-800 rounded-lg px-2 py-1.5 text-xs text-zinc-200 outline-none"
                            >
                              <option value="css">CSS-селектор</option>
                              <option value="text">
                                По подписи / placeholder
                              </option>
                            </select>
                            <input
                              type="text"
                              value={step.selector}
                              onChange={(e) =>
                                updateStep(idx, { selector: e.target.value })
                              }
                              placeholder={
                                step.matchBy === "text"
                                  ? "Например: Поиск, Email, Пароль"
                                  : "Например: input[name='q'], #email"
                              }
                              className="flex-1 min-w-[200px] bg-zinc-950/90 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-zinc-600"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-3">
                            <input
                              type="text"
                              value={step.text}
                              onChange={(e) =>
                                updateStep(idx, { text: e.target.value })
                              }
                              placeholder="Текст, который нужно ввести..."
                              className="flex-1 min-w-[200px] bg-zinc-950/90 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-zinc-600"
                            />
                            <label className="flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={step.clearFirst}
                                onChange={(e) =>
                                  updateStep(idx, {
                                    clearFirst: e.target.checked,
                                  })
                                }
                              />
                              Очистить
                            </label>
                            <label className="flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={step.pressEnter}
                                onChange={(e) =>
                                  updateStep(idx, {
                                    pressEnter: e.target.checked,
                                  })
                                }
                              />
                              Enter
                            </label>
                            <label
                              className="flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer"
                              title="Печатать текст по одной букве с естественной задержкой 55–160 мс"
                            >
                              <input
                                type="checkbox"
                                checked={Boolean(step.humanType)}
                                onChange={(e) =>
                                  updateStep(idx, {
                                    humanType: e.target.checked,
                                  })
                                }
                                className="accent-[var(--accent)] cursor-pointer"
                              />
                              По буквам
                            </label>
                          </div>
                        </div>
                      )}

                      {kind === "scroll" && (
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={step.scrollMode}
                            onChange={(e) =>
                              updateStep(idx, { scrollMode: e.target.value })
                            }
                            className="bg-zinc-950/90 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 outline-none"
                          >
                            <option value="down">Вниз (на пиксели)</option>
                            <option value="up">Вверх (на пиксели)</option>
                            <option value="bottom">В самый низ</option>
                            <option value="top">В самый верх</option>
                            <option value="toElement">До элемента</option>
                          </select>
                          {(step.scrollMode === "down" ||
                            step.scrollMode === "up") && (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min={50}
                                max={10000}
                                step={100}
                                value={step.pixels}
                                onChange={(e) =>
                                  updateStep(idx, {
                                    pixels: Math.max(
                                      50,
                                      Number(e.target.value) || 500
                                    ),
                                  })
                                }
                                className="w-24 bg-zinc-950/90 border border-zinc-800 rounded-lg px-2 py-1 text-xs text-zinc-200 outline-none"
                              />
                              <span className="text-[11px] text-zinc-500">
                                px
                              </span>
                            </div>
                          )}
                          {step.scrollMode === "toElement" && (
                            <input
                              type="text"
                              value={step.selector}
                              onChange={(e) =>
                                updateStep(idx, { selector: e.target.value })
                              }
                              placeholder="CSS-селектор или текст элемента"
                              className="flex-1 min-w-[200px] bg-zinc-950/90 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 outline-none"
                            />
                          )}
                        </div>
                      )}

                      {kind === "key" && (
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-zinc-400">
                            Клавиша:
                          </span>
                          <select
                            value={step.key || "Enter"}
                            onChange={(e) =>
                              updateStep(idx, { key: e.target.value })
                            }
                            className="bg-zinc-950/90 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 outline-none"
                          >
                            <option value="Enter">Enter</option>
                            <option value="Tab">Tab</option>
                            <option value="Escape">Escape</option>
                            <option value="Backspace">Backspace</option>
                            <option value="ArrowDown">ArrowDown</option>
                            <option value="ArrowUp">ArrowUp</option>
                            <option value=" ">Space</option>
                          </select>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Bottom quick-add blocks bar */}
            <div className="p-3 border-t border-zinc-800/80 bg-[#0b0d10]/95 flex flex-wrap items-center gap-1.5 shrink-0">
              <span className="text-[11px] text-zinc-500 mr-1">
                + Добавить шаг:
              </span>
              {STEP_KINDS.map((kind) => {
                const meta = STEP_META[kind];
                const Icon = meta.icon;
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => addStep(kind)}
                    className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Icon className="w-3.5 h-3.5 opacity-80" />
                    {meta.label}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* JSON Import Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#111318] border border-zinc-800 p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold text-white">
                Импорт сценария из JSON
              </div>
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-400">
              Вставьте JSON, экспортированный из RocketOne или сгенерированный
              ИИ-ассистентом (объект со списком{" "}
              <code className="text-zinc-200">steps</code> или просто массив
              шагов).
            </p>
            <textarea
              rows={9}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={`{\n  "name": "Мой сценарий",\n  "steps": [\n    { "kind": "goto", "url": "https://example.com" },\n    { "kind": "wait", "ms": 1500 },\n    { "kind": "click", "matchBy": "text", "selector": "Войти" }\n  ]\n}`}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-xl p-3 text-xs text-zinc-200 font-mono outline-none focus:border-zinc-600"
            />
            {importError && (
              <div className="text-xs text-red-400">{importError}</div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="px-3 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={handleImportSubmit}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold gx-accent-bg text-white cursor-pointer"
              >
                Импортировать
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
