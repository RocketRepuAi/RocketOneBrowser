import { useEffect, useState } from "react";
import { Check, Download, Loader2, Puzzle, RefreshCw, Trash2 } from "lucide-react";
import type { BrowserProfile, CatalogExtension } from "../types";
import {
  installCatalogExtension,
  listExtensionsCatalog,
  uninstallCatalogExtension,
} from "../api";

interface ExtensionsViewProps {
  profiles: BrowserProfile[];
  onRefreshLogs: () => Promise<void>;
}

export function ExtensionsView({ profiles, onRefreshLogs }: ExtensionsViewProps) {
  const [items, setItems] = useState<CatalogExtension[]>([]);
  const [loading, setLoading] = useState(true);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [targetProfile, setTargetProfile] = useState<string>("__all__");
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(
    null
  );

  const load = async () => {
    setLoading(true);
    try {
      const list = await listExtensionsCatalog();
      setItems(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleInstall = async (slug: string) => {
    setBusySlug(slug);
    setNotice(null);
    try {
      const pid = targetProfile === "__all__" ? null : targetProfile;
      const msg = await installCatalogExtension(slug, pid);
      setNotice({
        kind: "ok",
        text: `${msg} Переоткройте вкладку профиля, чтобы расширение активировалось.`,
      });
      await load();
      await onRefreshLogs();
    } catch (e) {
      setNotice({ kind: "err", text: String(e) });
    } finally {
      setBusySlug(null);
    }
  };

  const handleUninstall = async (slug: string) => {
    setBusySlug(slug);
    setNotice(null);
    try {
      const pid = targetProfile === "__all__" ? null : targetProfile;
      const msg = await uninstallCatalogExtension(slug, pid);
      setNotice({ kind: "ok", text: msg });
      await load();
      await onRefreshLogs();
    } catch (e) {
      setNotice({ kind: "err", text: String(e) });
    } finally {
      setBusySlug(null);
    }
  };

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white flex items-center gap-2.5">
            <Puzzle className="w-5 h-5 gx-accent-text" />
            Расширения в 1 клик
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Официальные расширения с Mozilla Add-ons — устанавливаются сразу во все профили или в выбранный профиль
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={targetProfile}
            onChange={(e) => setTargetProfile(e.target.value)}
            className="bg-[#111419] border border-zinc-800 rounded-lg px-3 py-1.5 text-xs text-zinc-200 outline-none"
          >
            <option value="__all__">Все профили сразу (глобально)</option>
            <option value="__default__">Только «Без профиля»</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                Только «{p.name}»
              </option>
            ))}
          </select>
          <button
            onClick={load}
            className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
            title="Обновить список"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs ${
            notice.kind === "ok"
              ? "bg-emerald-950/40 border-emerald-800/50 text-emerald-300"
              : "bg-red-950/40 border-red-800/50 text-red-300"
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {items.map((ext) => {
          const isBusy = busySlug === ext.slug;
          return (
            <div
              key={ext.slug}
              className="gx-card rounded-2xl p-4 flex flex-col justify-between gap-4 border border-zinc-800/80"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md bg-zinc-800/90 text-zinc-300">
                    {ext.category}
                  </span>
                  {ext.installedGlobal && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-950/60 text-emerald-400 border border-emerald-800/40 flex items-center gap-1">
                      <Check className="w-3 h-3" /> Установлено
                    </span>
                  )}
                </div>
                <h3 className="text-sm font-bold text-white">{ext.name}</h3>
                <p className="text-xs text-zinc-400 mt-1.5 leading-relaxed">
                  {ext.description}
                </p>
              </div>

              <div className="flex items-center gap-2 pt-2 border-t border-zinc-800/60">
                <button
                  disabled={isBusy}
                  onClick={() => handleInstall(ext.slug)}
                  className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold gx-accent-bg text-[#0b0c0e] hover:brightness-110 transition cursor-pointer disabled:opacity-60"
                >
                  {isBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  {ext.installedGlobal && targetProfile === "__all__"
                    ? "Обновить"
                    : "Установить"}
                </button>
                {(ext.installedGlobal || targetProfile !== "__all__") && (
                  <button
                    disabled={isBusy}
                    onClick={() => handleUninstall(ext.slug)}
                    className="p-2 rounded-lg bg-zinc-800/90 hover:bg-red-950/70 text-zinc-400 hover:text-red-300 transition cursor-pointer disabled:opacity-50"
                    title="Удалить расширение"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
