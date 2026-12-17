import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Wifi,
  XCircle,
} from "lucide-react";
import type { ProxyCheckResult } from "../types";

export interface ProxyParts {
  scheme: "socks5" | "http" | "https";
  host: string;
  port: string;
  username: string;
  password: string;
}

export function parseProxyString(raw: string): ProxyParts {
  const s = raw.trim();
  if (!s) {
    return { scheme: "socks5", host: "", port: "", username: "", password: "" };
  }

  let scheme: "socks5" | "http" | "https" = "socks5";
  let rest = s;

  const schemeMatch = rest.match(/^(socks5h?|socks4|https?):\/\//i);
  if (schemeMatch) {
    const sc = schemeMatch[1].toLowerCase();
    if (sc === "http") scheme = "http";
    else if (sc === "https") scheme = "https";
    else scheme = "socks5";
    rest = rest.slice(schemeMatch[0].length);
  }
  rest = rest.replace(/\/+$/, "");

  // Case 1: user:pass@host:port
  const atIdx = rest.lastIndexOf("@");
  if (atIdx !== -1) {
    const auth = rest.slice(0, atIdx);
    const hostPort = rest.slice(atIdx + 1);
    const colonAuth = auth.indexOf(":");
    const username = colonAuth !== -1 ? auth.slice(0, colonAuth) : auth;
    const password = colonAuth !== -1 ? auth.slice(colonAuth + 1) : "";
    const colonHost = hostPort.lastIndexOf(":");
    const host = colonHost !== -1 ? hostPort.slice(0, colonHost) : hostPort;
    const port = colonHost !== -1 ? hostPort.slice(colonHost + 1) : "";
    return { scheme, host, port, username, password };
  }

  // Case 2: host:port:user:pass (4 colon-separated parts)
  const parts = rest.split(":");
  if (parts.length === 4 && /^\d+$/.test(parts[1])) {
    return {
      scheme,
      host: parts[0],
      port: parts[1],
      username: parts[2],
      password: parts[3],
    };
  }

  // Case 3: host:port
  if (parts.length === 2) {
    return {
      scheme,
      host: parts[0],
      port: parts[1],
      username: "",
      password: "",
    };
  }

  return { scheme, host: rest, port: "", username: "", password: "" };
}

export function buildProxyString(parts: ProxyParts): string {
  const host = parts.host.trim();
  const port = parts.port.trim();
  const user = parts.username.trim();
  const pass = parts.password.trim();
  if (!host) return "";
  const hostPort = port ? `${host}:${port}` : host;
  const auth = user ? (pass ? `${user}:${pass}@` : `${user}@`) : "";
  return `${parts.scheme}://${auth}${hostPort}`;
}

interface ProxyFieldsEditorProps {
  value: string;
  onChange: (nextUrl: string) => void;
  checking: boolean;
  checkResult: ProxyCheckResult | null;
  onCheck: (url: string) => void;
  onApplyGeo: (res: ProxyCheckResult) => void;
  appliedWebrtcIp?: string | null;
  appliedLat?: number | null;
  appliedLon?: number | null;
}

export function ProxyFieldsEditor({
  value,
  onChange,
  checking,
  checkResult,
  onCheck,
  onApplyGeo,
  appliedWebrtcIp,
  appliedLat,
  appliedLon,
}: ProxyFieldsEditorProps) {
  const [showPass, setShowPass] = useState(false);
  const [parts, setParts] = useState<ProxyParts>(() => parseProxyString(value));
  const lastEmittedRef = useRef<string>(value);

  useEffect(() => {
    if (value !== lastEmittedRef.current) {
      lastEmittedRef.current = value;
      setParts(parseProxyString(value));
    }
  }, [value]);

  const updateParts = (patch: Partial<ProxyParts>) => {
    const next: ProxyParts = { ...parts, ...patch };
    setParts(next);
    const built = buildProxyString(next);
    lastEmittedRef.current = built;
    onChange(built);
  };

  // Smart paste: pasting "ip:port:user:pass" or "socks5://user:pass@ip:port" into Host auto-fills all 4 fields!
  const handleHostPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text").trim();
    if (text.includes(":") || text.includes("@") || text.includes("://")) {
      const parsed = parseProxyString(text);
      if (parsed.host && parsed.port) {
        e.preventDefault();
        // Keep currently selected scheme if pasted string didn't specify one
        if (!/^(socks5h?|socks4|https?):\/\//i.test(text)) {
          parsed.scheme = parts.scheme;
        }
        setParts(parsed);
        const built = buildProxyString(parsed);
        lastEmittedRef.current = built;
        onChange(built);
      }
    }
  };

  const canCheck = Boolean(parts.host.trim() && parts.port.trim());

  return (
    <div className="rounded-xl bg-[#0d1014] border border-zinc-800/90 p-3 space-y-2.5">
      {/* Row 1: Protocol selector */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-zinc-400">Тип прокси</span>
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#090b0e] border border-zinc-800">
          {(["socks5", "http", "https"] as const).map((sc) => (
            <button
              key={sc}
              type="button"
              onClick={() => updateParts({ scheme: sc })}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold uppercase transition cursor-pointer ${
                parts.scheme === sc
                  ? "gx-accent-bg text-[#0b0c0e]"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {sc}
            </button>
          ))}
        </div>
      </div>

      {/* Row 2: Host : Port */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="text-[11px] text-zinc-400">Хост (IP) : Порт</label>
          <span className="text-[10px] text-zinc-500">
            можно вставить <code className="text-zinc-400">ip:port:login:pass</code>
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={parts.host}
            onPaste={handleHostPaste}
            onChange={(e) => updateParts({ host: e.target.value })}
            placeholder="185.12.34.56"
            className="flex-1 min-w-0 bg-[#090b0e] border border-zinc-800 focus:border-[var(--accent)] rounded-lg px-3 py-2 text-xs font-mono text-white placeholder-zinc-600 outline-none"
          />
          <span className="text-zinc-500 font-mono font-bold text-xs select-none">:</span>
          <input
            type="text"
            value={parts.port}
            onChange={(e) => updateParts({ port: e.target.value.replace(/[^\d]/g, "") })}
            placeholder="59101"
            className="w-24 bg-[#090b0e] border border-zinc-800 focus:border-[var(--accent)] rounded-lg px-3 py-2 text-xs font-mono text-white placeholder-zinc-600 outline-none"
          />
        </div>
      </div>

      {/* Row 3: Login & Password */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-[11px] text-zinc-400 mb-1">Логин прокси</label>
          <input
            type="text"
            value={parts.username}
            onChange={(e) => updateParts({ username: e.target.value })}
            placeholder="Логин (если нужен)"
            className="w-full bg-[#090b0e] border border-zinc-800 focus:border-[var(--accent)] rounded-lg px-3 py-2 text-xs font-mono text-white placeholder-zinc-600 outline-none"
          />
        </div>
        <div>
          <label className="block text-[11px] text-zinc-400 mb-1">Пароль прокси</label>
          <div className="relative">
            <input
              type={showPass ? "text" : "password"}
              value={parts.password}
              onChange={(e) => updateParts({ password: e.target.value })}
              placeholder="Пароль"
              className="w-full bg-[#090b0e] border border-zinc-800 focus:border-[var(--accent)] rounded-lg pl-3 pr-8 py-2 text-xs font-mono text-white placeholder-zinc-600 outline-none"
            />
            <button
              type="button"
              onClick={() => setShowPass((v) => !v)}
              title={showPass ? "Скрыть пароль" : "Показать пароль"}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
            >
              {showPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Row 4: Built-in IP Checker button + inline green status */}
      <div className="pt-0.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={checking || !canCheck}
          onClick={() => onCheck(value)}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 text-zinc-100 transition cursor-pointer disabled:opacity-40 flex items-center gap-1.5 shrink-0"
        >
          {checking ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin gx-accent-text" />
          ) : (
            <Wifi className="w-3.5 h-3.5 gx-accent-text" />
          )}
          Проверить прокси
        </button>

        {checkResult && checkResult.ok && (
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
            <span className="text-[11px] font-medium text-emerald-400 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>
                ОК · <b className="text-emerald-300 font-mono">{checkResult.ip}</b> ·{" "}
                {checkResult.countryCode} {checkResult.city || checkResult.country} ·{" "}
                {checkResult.latencyMs} мс
              </span>
            </span>
            <button
              type="button"
              onClick={() => onApplyGeo(checkResult)}
              className="px-2 py-1 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/30 text-[11px] text-emerald-200 font-semibold cursor-pointer shrink-0"
            >
              Подобрать гео по IP
            </button>
          </div>
        )}

        {checkResult && !checkResult.ok && (
          <span className="text-[11px] text-rose-400 flex items-center gap-1 flex-1 min-w-0">
            <XCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{checkResult.error || "Прокси не отвечает"}</span>
          </span>
        )}
      </div>

      {appliedWebrtcIp && (
        <div className="text-[10px] text-emerald-400/90 flex items-center gap-1">
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          Гео и WebRTC синхронизированы: IP {appliedWebrtcIp}
          {appliedLat != null && appliedLon != null
            ? ` · ${appliedLat.toFixed(2)}, ${appliedLon.toFixed(2)}`
            : ""}
        </div>
      )}
    </div>
  );
}
