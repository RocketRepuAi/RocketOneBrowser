import { useEffect, useMemo, useRef, useState } from "react";
import { FolderPlus, Globe, X } from "lucide-react";
import {
  DEFAULT_BROWSER_ID,
  isTauri,
  onTabContextAction,
  openTabContextMenu,
} from "../api";
import type { BrowserProfile } from "../types";

export interface SessionTabGroup {
  id: string;
  name: string;
  color: string;
  collapsed: boolean;
  memberIds: string[];
}

const GROUP_COLORS = [
  "#3b82f6",
  "#22c55e",
  "#ef4444",
  "#f97316",
  "#a855f7",
  "#06b6d4",
  "#eab308",
];

const ORDER_KEY = "rocketone_tab_order_v1";
const GROUPS_KEY = "rocketone_tab_groups_v1";

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

interface SessionTabStripProps {
  runningIds: string[];
  profiles: BrowserProfile[];
  activeBrowserId: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
}

export function SessionTabStrip({
  runningIds,
  profiles,
  activeBrowserId,
  onSelect,
  onClose,
}: SessionTabStripProps) {
  const [tabOrder, setTabOrder] = useState<string[]>(() =>
    loadJson<string[]>(ORDER_KEY, [])
  );
  const [groups, setGroups] = useState<SessionTabGroup[]>(() =>
    loadJson<SessionTabGroup[]>(GROUPS_KEY, [])
  );
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [hoverGroupId, setHoverGroupId] = useState<string | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");

  const dragStateRef = useRef<{
    id: string;
    startX: number;
    moved: boolean;
  } | null>(null);

  const groupsRef = useRef<SessionTabGroup[]>(groups);
  groupsRef.current = groups;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    try {
      localStorage.setItem(ORDER_KEY, JSON.stringify(tabOrder));
    } catch {
      // ignore
    }
  }, [tabOrder]);

  useEffect(() => {
    try {
      localStorage.setItem(GROUPS_KEY, JSON.stringify(groups));
    } catch {
      // ignore
    }
  }, [groups]);

  const orderedIds = useMemo(() => {
    const existing = tabOrder.filter((id) => runningIds.includes(id));
    const added = runningIds.filter((id) => !existing.includes(id));
    return [...existing, ...added];
  }, [tabOrder, runningIds]);

  const orderedIdsRef = useRef<string[]>(orderedIds);
  orderedIdsRef.current = orderedIds;

  const groupByMember = useMemo(() => {
    const map = new Map<string, SessionTabGroup>();
    for (const g of groups) {
      for (const m of g.memberIds) {
        if (runningIds.includes(m)) {
          map.set(m, g);
        }
      }
    }
    return map;
  }, [groups, runningIds]);

  const groupByMemberRef = useRef(groupByMember);
  groupByMemberRef.current = groupByMember;

  const moveTab = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const base = [...orderedIdsRef.current];
    const fromIdx = base.indexOf(sourceId);
    const toIdx = base.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    base.splice(fromIdx, 1);
    base.splice(toIdx, 0, sourceId);
    setTabOrder(base);

    const targetGroup = groupByMemberRef.current.get(targetId);
    setGroups((prev) =>
      prev
        .map((g) => {
          const without = g.memberIds.filter((m) => m !== sourceId);
          if (targetGroup && g.id === targetGroup.id) {
            return { ...g, collapsed: false, memberIds: [...without, sourceId] };
          }
          return { ...g, memberIds: without };
        })
        .filter((g) => g.memberIds.length > 0)
    );
  };

  const assignToGroup = (sourceId: string, groupId: string) => {
    setGroups((prev) =>
      prev
        .map((g) => {
          const without = g.memberIds.filter((m) => m !== sourceId);
          if (g.id === groupId) {
            return { ...g, collapsed: false, memberIds: [...without, sourceId] };
          }
          return { ...g, memberIds: without };
        })
        .filter((g) => g.memberIds.length > 0)
    );
  };

  const removeFromGroup = (memberId: string) => {
    setGroups((prev) =>
      prev
        .map((g) => ({
          ...g,
          memberIds: g.memberIds.filter((m) => m !== memberId),
        }))
        .filter((g) => g.memberIds.length > 0)
    );
  };

  const createGroupFor = (memberId: string) => {
    const curGroups = groupsRef.current;
    const color = GROUP_COLORS[curGroups.length % GROUP_COLORS.length];
    const id = `grp_${Date.now()}`;
    const name = `Группа ${curGroups.length + 1}`;
    setGroups((prev) => [
      ...prev
        .map((g) => ({
          ...g,
          memberIds: g.memberIds.filter((m) => m !== memberId),
        }))
        .filter((g) => g.memberIds.length > 0),
      { id, name, color, collapsed: false, memberIds: [memberId] },
    ]);
    setEditingGroupId(id);
    setEditingName(name);
  };

  const toggleGroupCollapse = (groupId: string) => {
    setGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...g, collapsed: !g.collapsed } : g))
    );
  };

  // Listen to commands chosen from the floating Chrome-style right-click menu
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    onTabContextAction((ev) => {
      switch (ev.action) {
        case "group-color":
          if (ev.targetId && ev.color) {
            setGroups((prev) =>
              prev.map((g) =>
                g.id === ev.targetId ? { ...g, color: ev.color! } : g
              )
            );
          }
          break;
        case "group-rename":
          if (ev.targetId) {
            const grp = groupsRef.current.find((g) => g.id === ev.targetId);
            if (grp) {
              setEditingGroupId(grp.id);
              setEditingName(grp.name);
            }
          }
          break;
        case "group-toggle":
          if (ev.targetId) toggleGroupCollapse(ev.targetId);
          break;
        case "group-ungroup":
          if (ev.targetId) {
            setGroups((prev) => prev.filter((g) => g.id !== ev.targetId));
          }
          break;
        case "group-close-all":
          if (ev.targetId) {
            const grp = groupsRef.current.find((g) => g.id === ev.targetId);
            if (grp) {
              const toClose = [...grp.memberIds];
              setGroups((prev) => prev.filter((g) => g.id !== ev.targetId));
              for (const mid of toClose) {
                onCloseRef.current(mid);
              }
            }
          }
          break;
        case "tab-new-group":
          if (ev.targetId) createGroupFor(ev.targetId);
          break;
        case "tab-add-to-group":
          if (ev.targetId && ev.groupId) assignToGroup(ev.targetId, ev.groupId);
          break;
        case "tab-remove-from-group":
          if (ev.targetId) removeFromGroup(ev.targetId);
          break;
        case "tab-close":
          if (ev.targetId) onCloseRef.current(ev.targetId);
          break;
        default:
          break;
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, []);

  // Smooth Chrome-style live Pointer Events drag-and-drop (immune to Tauri window drag-region!)
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      if (!ds.moved && Math.abs(e.clientX - ds.startX) > 5) {
        ds.moved = true;
        setDraggingId(ds.id);
      }
      if (!ds.moved) return;

      const els = document.elementsFromPoint(e.clientX, e.clientY);
      const tabEl = els.find((el) => el.hasAttribute("data-session-tab-id"));
      const grpEl = els.find((el) => el.hasAttribute("data-session-group-id"));

      if (tabEl) {
        const targetId = tabEl.getAttribute("data-session-tab-id");
        setHoverGroupId(null);
        if (targetId && targetId !== ds.id) {
          moveTab(ds.id, targetId);
        }
      } else if (grpEl) {
        const gid = grpEl.getAttribute("data-session-group-id");
        setHoverGroupId(gid);
      } else {
        setHoverGroupId(null);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      dragStateRef.current = null;

      if (ds.moved) {
        const els = document.elementsFromPoint(e.clientX, e.clientY);
        const grpEl = els.find((el) => el.hasAttribute("data-session-group-id"));
        if (grpEl) {
          const gid = grpEl.getAttribute("data-session-group-id");
          if (gid) assignToGroup(ds.id, gid);
        }
      } else {
        onSelect(ds.id);
      }
      setDraggingId(null);
      setHoverGroupId(null);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [onSelect]);

  if (runningIds.length <= 1 && groups.length === 0) {
    return null;
  }

  const commitRename = () => {
    if (!editingGroupId) return;
    const trimmed = editingName.trim();
    if (trimmed) {
      setGroups((prev) =>
        prev.map((g) => (g.id === editingGroupId ? { ...g, name: trimmed } : g))
      );
    }
    setEditingGroupId(null);
  };

  const openGroupMenu = (e: React.MouseEvent, group: SessionTabGroup) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isTauri()) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    openTabContextMenu(rect.left, rect.bottom, 186, {
      kind: "group",
      targetId: group.id,
      groupName: group.name,
      groupColor: group.color,
      groupCollapsed: group.collapsed,
      groups: groups.map((g) => ({ id: g.id, name: g.name, color: g.color })),
    }).catch(() => {});
  };

  const openTabMenu = (e: React.MouseEvent, rid: string, inGroupId: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isTauri()) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const otherGroupsCount = groups.filter((g) => g.id !== inGroupId).length;
    const rows = 2 + otherGroupsCount + (inGroupId ? 1 : 0);
    const heightCss = 22 + rows * 31;
    openTabContextMenu(rect.left, rect.bottom, heightCss, {
      kind: "tab",
      targetId: rid,
      inGroupId,
      groups: groups.map((g) => ({ id: g.id, name: g.name, color: g.color })),
    }).catch(() => {});
  };

  const renderedGroupIds = new Set<string>();
  const items: Array<
    | { kind: "group"; group: SessionTabGroup; members: string[] }
    | { kind: "tab"; id: string }
  > = [];

  for (const rid of orderedIds) {
    const grp = groupByMember.get(rid);
    if (grp) {
      if (!renderedGroupIds.has(grp.id)) {
        renderedGroupIds.add(grp.id);
        const members = orderedIds.filter(
          (id) => groupByMember.get(id)?.id === grp.id
        );
        items.push({ kind: "group", group: grp, members });
      }
    } else {
      items.push({ kind: "tab", id: rid });
    }
  }

  const renderTab = (rid: string, group?: SessionTabGroup) => {
    const isDef = rid === DEFAULT_BROWSER_ID;
    const prof = isDef ? null : profiles.find((p) => p.id === rid);
    if (!isDef && !prof) return null;
    const isActiveTab = activeBrowserId === rid;
    const isDragging = draggingId === rid;

    return (
      <div
        key={rid}
        data-session-tab-id={rid}
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          if ((e.target as HTMLElement).closest("button")) return;
          e.stopPropagation();
          dragStateRef.current = { id: rid, startX: e.clientX, moved: false };
        }}
        onContextMenu={(e) => openTabMenu(e, rid, group?.id ?? null)}
        title="Потяните для смены порядка • ПКМ — меню вкладки"
        style={
          group
            ? { borderBottomColor: group.color, borderBottomWidth: 2 }
            : undefined
        }
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-t-lg text-xs cursor-grab active:cursor-grabbing select-none border transition-colors ${
          isActiveTab
            ? "bg-[#15181d] text-white gx-accent-border"
            : "bg-[#0e1014] text-zinc-400 border-zinc-800/80 hover:text-zinc-200"
        } ${isDragging ? "ring-1 ring-[var(--accent)] scale-[1.03] z-10" : ""}`}
      >
        {isDef ? (
          <Globe className="w-3 h-3 text-zinc-400 shrink-0" />
        ) : (
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: prof!.tagColor }}
          />
        )}
        <span className="max-w-[105px] truncate font-medium">
          {isDef ? "Без профиля" : prof!.name}
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose(rid);
          }}
          className="text-zinc-500 hover:text-red-400 cursor-pointer"
          title="Закрыть сессию"
        >
          <X className="w-3 h-3" />
        </button>
      </div>
    );
  };

  return (
    <div
      className="flex items-center gap-1.5 pl-2 border-l border-zinc-800 h-full shrink-0"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {items.map((item) => {
        if (item.kind === "tab") {
          return renderTab(item.id);
        }
        const { group, members } = item;
        const isGroupDrop = hoverGroupId === group.id;
        const isEditing = editingGroupId === group.id;

        return (
          <div
            key={group.id}
            className="flex items-center gap-1 px-1 py-0.5 rounded-lg bg-zinc-900/60 border border-zinc-800/70"
          >
            {/* Chrome-style colored Group Pill */}
            <div
              data-session-group-id={group.id}
              onClick={() => {
                if (!isEditing) toggleGroupCollapse(group.id);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                setEditingGroupId(group.id);
                setEditingName(group.name);
              }}
              onContextMenu={(e) => openGroupMenu(e, group)}
              title="Клик — свернуть/развернуть • ПКМ — меню группы"
              style={{
                backgroundColor: `${group.color}26`,
                borderColor: `${group.color}80`,
              }}
              className={`flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold text-white border cursor-pointer select-none ${
                isGroupDrop ? "ring-1 ring-white" : ""
              }`}
            >
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: group.color }}
              />
              {isEditing ? (
                <input
                  autoFocus
                  value={editingName}
                  onChange={(e) => setEditingName(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitRename();
                    if (e.key === "Escape") setEditingGroupId(null);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-20 bg-zinc-950/80 text-white text-[11px] px-1 rounded outline-none border border-zinc-600"
                />
              ) : (
                <span className="max-w-[85px] truncate">
                  {group.name}
                  {group.collapsed ? ` (${members.length})` : ""}
                </span>
              )}
            </div>

            {!group.collapsed && members.map((rid) => renderTab(rid, group))}
          </div>
        );
      })}

      {/* Quick button to create a new Chrome-style group for the active session */}
      {runningIds.length > 1 && (
        <button
          type="button"
          onClick={() => {
            const target = activeBrowserId ?? orderedIds[0];
            if (target) createGroupFor(target);
          }}
          className="w-6 h-6 rounded-md flex items-center justify-center text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800/80 transition cursor-pointer shrink-0"
          title="Создать группу для активного профиля"
        >
          <FolderPlus className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
