import { useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FolderMinus,
  FolderPlus,
  Pencil,
  Trash2,
  Ungroup,
  X,
} from "lucide-react";
import {
  onTabContextRefresh,
  tabContextMenuAction,
  type TabContextActionPayload,
  type TabContextMenuPayload,
} from "../api";

const GROUP_COLORS = [
  "#3b82f6",
  "#22c55e",
  "#ef4444",
  "#f97316",
  "#a855f7",
  "#06b6d4",
  "#eab308",
];

export function TabContextMenuPopup() {
  const [ctx, setCtx] = useState<TabContextMenuPayload | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    onTabContextRefresh((payload) => {
      setConfirmClose(false);
      setCtx(payload);
    }).then((fn) => {
      unlisten = fn;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setConfirmClose(false);
        tabContextMenuAction({ action: "close-menu" }).catch(() => {});
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      unlisten?.();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const send = (payload: TabContextActionPayload) => {
    setConfirmClose(false);
    tabContextMenuAction(payload).catch(() => {});
  };

  if (!ctx) {
    return (
      <div className="h-screen w-screen bg-[#111318] border border-zinc-800 rounded-xl" />
    );
  }

  return (
    <div className="h-screen w-screen bg-[#111318] text-zinc-100 border border-zinc-800 rounded-xl p-1.5 flex flex-col gap-0.5 select-none overflow-hidden outline-none text-xs">
      {ctx.kind === "group" ? (
        <>
          {/* Chrome-style 7-color swatch row */}
          <div className="px-2 py-1.5 flex items-center justify-between gap-1 border-b border-zinc-800/80 mb-0.5">
            {GROUP_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() =>
                  send({ action: "group-color", targetId: ctx.targetId, color: c })
                }
                style={{ backgroundColor: c }}
                className={`w-4 h-4 rounded-full cursor-pointer transition-transform hover:scale-115 ${
                  ctx.groupColor === c
                    ? "ring-2 ring-white ring-offset-1 ring-offset-[#111318]"
                    : ""
                }`}
                title="Выбрать цвет группы"
              />
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              send({ action: "group-rename", targetId: ctx.targetId })
            }
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-zinc-800/90 text-zinc-200 flex items-center gap-2 cursor-pointer text-left"
          >
            <Pencil className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            <span>Переименовать группу</span>
          </button>

          <button
            type="button"
            onClick={() =>
              send({ action: "group-toggle", targetId: ctx.targetId })
            }
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-zinc-800/90 text-zinc-200 flex items-center gap-2 cursor-pointer text-left"
          >
            {ctx.groupCollapsed ? (
              <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            )}
            <span>
              {ctx.groupCollapsed ? "Развернуть группу" : "Свернуть группу"}
            </span>
          </button>

          <div className="my-0.5 border-t border-zinc-800/80" />

          <button
            type="button"
            onClick={() =>
              send({ action: "group-ungroup", targetId: ctx.targetId })
            }
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-zinc-800/90 text-zinc-200 flex items-center gap-2 cursor-pointer text-left"
          >
            <Ungroup className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            <span>Разгруппировать</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (!confirmClose) {
                setConfirmClose(true);
              } else {
                send({ action: "group-close-all", targetId: ctx.targetId });
              }
            }}
            className={`w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2 cursor-pointer text-left transition-colors ${
              confirmClose
                ? "bg-red-600/90 hover:bg-red-600 text-white font-semibold"
                : "hover:bg-red-950/70 text-red-400"
            }`}
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>
              {confirmClose ? "Точно закрыть все?" : "Закрыть группу"}
            </span>
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={() =>
              send({ action: "tab-new-group", targetId: ctx.targetId })
            }
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-zinc-800/90 text-zinc-200 flex items-center gap-2 cursor-pointer text-left"
          >
            <FolderPlus className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            <span>Добавить в новую группу</span>
          </button>

          {ctx.groups
            .filter((g) => g.id !== ctx.inGroupId)
            .map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() =>
                  send({
                    action: "tab-add-to-group",
                    targetId: ctx.targetId,
                    groupId: g.id,
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-lg hover:bg-zinc-800/90 text-zinc-200 flex items-center gap-2 cursor-pointer text-left"
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0 ml-0.5"
                  style={{ backgroundColor: g.color }}
                />
                <span className="truncate">В группу «{g.name}»</span>
              </button>
            ))}

          {ctx.inGroupId && (
            <button
              type="button"
              onClick={() =>
                send({ action: "tab-remove-from-group", targetId: ctx.targetId })
              }
              className="w-full px-2.5 py-1.5 rounded-lg hover:bg-zinc-800/90 text-zinc-200 flex items-center gap-2 cursor-pointer text-left"
            >
              <FolderMinus className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span>Убрать из группы</span>
            </button>
          )}

          <div className="my-0.5 border-t border-zinc-800/80" />

          <button
            type="button"
            onClick={() =>
              send({ action: "tab-close", targetId: ctx.targetId })
            }
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-red-950/70 text-red-400 flex items-center gap-2 cursor-pointer text-left"
          >
            <X className="w-3.5 h-3.5 shrink-0" />
            <span>Закрыть профиль</span>
          </button>
        </>
      )}
    </div>
  );
}
