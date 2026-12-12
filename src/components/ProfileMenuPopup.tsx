import { useCallback, useEffect, useState } from "react";
import { Globe, Layers } from "lucide-react";
import {
  DEFAULT_BROWSER_ID,
  getActiveBrowser,
  getConfig,
  getProfiles,
  getRunningProfiles,
  onProfileMenuRefresh,
  profileMenuAction,
} from "../api";
import type { BrowserProfile } from "../types";

export function ProfileMenuPopup() {
  const [profiles, setProfiles] = useState<BrowserProfile[]>([]);
  const [runningIds, setRunningIds] = useState<string[]>([]);
  const [activeId, setActiveId] = useState<string | null>(DEFAULT_BROWSER_ID);

  const loadData = useCallback(async () => {
    try {
      const [cfg, profs, running, active] = await Promise.all([
        getConfig(),
        getProfiles(),
        getRunningProfiles(),
        getActiveBrowser(),
      ]);
      document.documentElement.style.setProperty("--accent", cfg.accentColor);
      setProfiles(profs);
      setRunningIds(running);
      setActiveId(active);
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    loadData();
    let unlisten: (() => void) | undefined;
    onProfileMenuRefresh((snap) => {
      if (snap && Array.isArray(snap.profiles)) {
        document.documentElement.style.setProperty("--accent", snap.accentColor);
        setProfiles(snap.profiles);
        setRunningIds(snap.runningIds);
        setActiveId(snap.activeId);
      } else {
        loadData();
      }
    }).then((fn) => {
      unlisten = fn;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        profileMenuAction("close", null).catch(() => {});
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      unlisten?.();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [loadData]);

  const isDefaultActive = activeId === DEFAULT_BROWSER_ID;
  const isDefaultCached = runningIds.includes(DEFAULT_BROWSER_ID);

  return (
    <div className="h-screen w-screen bg-[#111318] text-zinc-100 border border-zinc-800 rounded-xl p-2.5 flex flex-col select-none overflow-hidden outline-none">
      <div className="px-2 pt-0.5 pb-2 border-b border-zinc-800/80 flex items-center justify-between shrink-0">
        <span className="text-[11px] font-semibold text-white">
          Режим и профили
        </span>
        <span className="text-[10px] text-zinc-500">Вкладки кэшируются</span>
      </div>

      <div className="flex-1 overflow-y-auto py-1.5 space-y-1">
        {/* Standard No-Profile Mode */}
        <button
          type="button"
          onClick={() =>
            profileMenuAction("switch", DEFAULT_BROWSER_ID).catch(() => {})
          }
          className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2 transition cursor-pointer ${
            isDefaultActive
              ? "gx-accent-soft border gx-accent-border text-white"
              : "hover:bg-zinc-800/80 text-zinc-200 border border-transparent"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Globe className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">Без профиля</div>
              <div className="text-[10px] text-zinc-500 truncate">
                Обычный браузер • свои вкладки
              </div>
            </div>
          </div>

          {isDefaultCached && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-950/80 text-emerald-400 border border-emerald-800/50 shrink-0">
              В памяти
            </span>
          )}
        </button>

        {profiles.length > 0 && (
          <div className="px-2 pt-1.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Профили
          </div>
        )}

        {profiles.map((p) => {
          const isCached = runningIds.includes(p.id);
          const isCurrent = activeId === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => profileMenuAction("switch", p.id).catch(() => {})}
              className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                isCurrent
                  ? "gx-accent-soft border gx-accent-border text-white"
                  : "hover:bg-zinc-800/80 text-zinc-300 border border-transparent"
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: p.tagColor }}
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{p.name}</div>
                  <div className="text-[10px] text-zinc-500 truncate">
                    {p.tag} • {p.fingerprint.osPreset.toUpperCase()}
                  </div>
                </div>
              </div>

              {isCached && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-950/80 text-emerald-400 border border-emerald-800/50 shrink-0">
                  В памяти
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="pt-2 border-t border-zinc-800/80 shrink-0">
        <button
          type="button"
          onClick={() => profileMenuAction("manage", null).catch(() => {})}
          className="w-full py-1.5 px-2.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-white bg-zinc-800/80 hover:bg-zinc-700 transition cursor-pointer flex items-center justify-center gap-1.5"
        >
          <Layers className="w-3.5 h-3.5" />
          Управление профилями…
        </button>
      </div>
    </div>
  );
}
