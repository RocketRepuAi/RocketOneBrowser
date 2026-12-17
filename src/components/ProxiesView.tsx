import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  XCircle,
  Clock,
  ShieldCheck,
} from "lucide-react";
import type { BrowserProfile, SavedProxy } from "../types";
import * as api from "../api";

interface Props {
  proxies: SavedProxy[];
  profiles: BrowserProfile[];
  onProxiesChanged: (next: SavedProxy[]) => void;
}

export const ProxiesView: React.FC<Props> = ({
  proxies,
  profiles,
  onProxiesChanged,
}) => {
  const [notice, setNotice] = useState<{ text: string; isError: boolean } | null>(null);
  const onNotify = (text: string, isError = false) => setNotice({ text, isError });
  const [bulkText, setBulkText] = useState("");
  const [adding, setAdding] = useState(false);
  const [checkingAll, setCheckingAll] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);

  // Map proxy URL -> list of profile names currently using it
  const usageMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const p of profiles) {
      if (p.networkMode === "custom" && p.customProxy.trim()) {
        const key = p.customProxy.trim();
        const arr = map.get(key) ?? [];
        arr.push(p.name);
        map.set(key, arr);
      }
    }
    return map;
  }, [profiles]);

  const stats = useMemo(() => {
    let ok = 0;
    let err = 0;
    let free = 0;
    for (const px of proxies) {
      if (px.status === "ok") ok++;
      if (px.status === "error") err++;
      if (!usageMap.has(px.url.trim())) free++;
    }
    return { total: proxies.length, ok, err, free };
  }, [proxies, usageMap]);

  const handleBulkAdd = async () => {
    if (!bulkText.trim()) return;
    setAdding(true);
    try {
      const updated = await api.addProxiesBulk(bulkText);
      onProxiesChanged(updated);
      setBulkText("");
      onNotify("Прокси добавлены в менеджер");
    } catch (e) {
      onNotify(String(e), true);
    } finally {
      setAdding(false);
    }
  };

  const handleCheckAll = async () => {
    if (proxies.length === 0) return;
    setCheckingAll(true);
    try {
      const updated = await api.checkAllProxies();
      onProxiesChanged(updated);
      const alive = updated.filter((p) => p.status === "ok").length;
      onNotify(`Проверка завершена: рабочих ${alive} из ${updated.length}`);
    } catch (e) {
      onNotify(String(e), true);
    } finally {
      setCheckingAll(false);
    }
  };

  const handleCheckOne = async (id: string) => {
    setCheckingId(id);
    try {
      const updatedOne = await api.checkSavedProxy(id);
      onProxiesChanged(proxies.map((p) => (p.id === id ? updatedOne : p)));
      if (updatedOne.status === "ok") {
        onNotify(
          `Прокси работает: ${updatedOne.country ?? ""} ${updatedOne.ip ?? ""} (${updatedOne.latencyMs ?? 0} мс)`
        );
      } else {
        onNotify(updatedOne.lastError || "Прокси не отвечает", true);
      }
    } catch (e) {
      onNotify(String(e), true);
    } finally {
      setCheckingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const updated = await api.deleteProxy(id);
      onProxiesChanged(updated);
    } catch (e) {
      onNotify(String(e), true);
    }
  };

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white flex items-center gap-2.5">
            <Server className="w-5 h-5 gx-accent-text" />
            Менеджер прокси
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Централизованный пул прокси с проверкой гео/пинга и контролем уникальности IP на профилях
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2 text-[11px] bg-white/[0.03] border border-white/[0.08] rounded-xl px-3 py-2">
            <span className="text-zinc-400">Всего: <b className="text-white">{stats.total}</b></span>
            <span className="text-zinc-600">·</span>
            <span className="text-emerald-400">Живых: <b>{stats.ok}</b></span>
            <span className="text-zinc-600">·</span>
            <span className="text-sky-400">Свободных: <b>{stats.free}</b></span>
            {stats.err > 0 && (
              <>
                <span className="text-zinc-600">·</span>
                <span className="text-rose-400">Ошибок: <b>{stats.err}</b></span>
              </>
            )}
          </div>
          <button
            onClick={handleCheckAll}
            disabled={checkingAll || proxies.length === 0}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 disabled:opacity-40 transition cursor-pointer"
          >
            {checkingAll ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            Проверить все
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            notice.isError
              ? "bg-red-950/50 border-red-800/60 text-red-200"
              : "bg-emerald-950/40 border-emerald-800/50 text-emerald-300"
          }`}
        >
          <span className="break-all">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
          >
            <XCircle className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Bulk Paste Card */}
      <div className="bg-[#121418]/90 border border-zinc-800 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-zinc-200">
            Массовое добавление прокси (по одному в строку)
          </div>
          <span className="text-[10px] text-zinc-500">
            Форматы: <code className="text-zinc-300">ip:port:user:pass</code> ·{" "}
            <code className="text-zinc-300">socks5://user:pass@ip:port</code> ·{" "}
            <code className="text-zinc-300">http://ip:port</code>
          </span>
        </div>
        <textarea
          rows={3}
          value={bulkText}
          onChange={(e) => setBulkText(e.target.value)}
          placeholder={"185.12.34.56:8000:login:password\nsocks5://user:pass@91.200.10.5:1080\n45.67.89.10:3128"}
          className="w-full px-3 py-2.5 rounded-xl bg-black/40 border border-white/10 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-[var(--accent)] resize-y"
        />
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-zinc-500 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            После проверки гео, часовой пояс, язык и WebRTC IP подставляются в профили автоматически
          </span>
          <button
            onClick={handleBulkAdd}
            disabled={adding || !bulkText.trim()}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white disabled:opacity-40 transition cursor-pointer"
          >
            {adding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            Добавить в пул
          </button>
        </div>
      </div>

      {/* Proxy List */}
      {proxies.length === 0 ? (
        <div className="bg-[#121418]/90 border border-zinc-800 rounded-2xl p-10 text-center">
          <Server className="w-8 h-8 text-zinc-600 mx-auto mb-2.5" />
          <div className="text-sm font-medium text-zinc-300">Пул прокси пока пуст</div>
          <p className="text-xs text-zinc-500 mt-1 max-w-md mx-auto">
            Вставьте купленные прокси в поле выше — вы сможете массово проверять их пинг и страну, а также автоматически раздавать по одному на каждый профиль.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {proxies.map((px) => {
            const usedBy = usageMap.get(px.url.trim()) ?? [];
            const isChecking = checkingId === px.id || checkingAll;
            return (
              <div
                key={px.id}
                className="bg-[#121418]/90 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 border border-zinc-800 hover:border-white/[0.12] transition"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    {px.status === "ok" ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : px.status === "error" ? (
                      <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    ) : (
                      <Clock className="w-4 h-4 text-zinc-500 shrink-0" />
                    )}
                    <span className="text-xs font-mono font-semibold text-white truncate">
                      {px.name}
                    </span>
                    {px.countryCode && (
                      <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-semibold text-zinc-200">
                        {px.countryCode}
                      </span>
                    )}
                    {(px.country || px.city) && (
                      <span className="text-[11px] text-zinc-300 flex items-center gap-1">
                        <Globe className="w-3 h-3 text-zinc-500" />
                        {[px.country, px.city].filter(Boolean).join(", ")}
                      </span>
                    )}
                    {px.ip && (
                      <span className="text-[10px] font-mono text-zinc-400 bg-black/30 px-1.5 py-0.5 rounded">
                        IP: {px.ip}
                      </span>
                    )}
                    {typeof px.latencyMs === "number" && px.status === "ok" && (
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                          px.latencyMs < 500
                            ? "bg-emerald-500/15 text-emerald-300"
                            : px.latencyMs < 1200
                            ? "bg-amber-500/15 text-amber-300"
                            : "bg-rose-500/15 text-rose-300"
                        }`}
                      >
                        {px.latencyMs} мс
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap text-[10px] text-zinc-500">
                    {px.timezone && <span>TZ: {px.timezone}</span>}
                    {px.language && <span>· Lang: {px.language}</span>}
                    {usedBy.length > 0 ? (
                      <span
                        className={`px-1.5 py-0.5 rounded font-medium ${
                          usedBy.length > 1
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-sky-500/15 text-sky-300"
                        }`}
                        title={
                          usedBy.length > 1
                            ? "Внимание: один IP используется сразу на нескольких профилях!"
                            : undefined
                        }
                      >
                        {usedBy.length > 1 ? "⚠ Дубль IP: " : "Профиль: "}
                        {usedBy.join(", ")}
                      </span>
                    ) : (
                      <span className="text-emerald-400/80">Свободен</span>
                    )}
                    {px.status === "error" && px.lastError && (
                      <span className="text-rose-400 truncate max-w-md">{px.lastError}</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => handleCheckOne(px.id)}
                    disabled={isChecking}
                    className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 flex items-center gap-1.5 disabled:opacity-40 transition cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${isChecking ? "animate-spin" : ""}`} />
                    Проверить
                  </button>
                  <button
                    onClick={() => handleDelete(px.id)}
                    title="Удалить прокси"
                    className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
