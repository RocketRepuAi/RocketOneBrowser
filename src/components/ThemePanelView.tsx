import { Check, ImagePlus, Palette } from "lucide-react";
import type { AppConfig } from "../types";

interface ThemePanelViewProps {
  config: AppConfig;
  onChangeConfig: (next: AppConfig) => void;
}

const ACCENT_SWATCHES = [
  { name: "Оливковый (по умолчанию)", hex: "#7a8f52" },
  { name: "GX Crimson", hex: "#fa1e4e" },
  { name: "Neon Pink", hex: "#ff2e93" },
  { name: "Flame Orange", hex: "#ff6b2b" },
  { name: "Cyber Gold", hex: "#f5c518" },
  { name: "Titanium", hex: "#c9d1d9" },
  { name: "Ultraviolet", hex: "#9b51e0" },
  { name: "Cobalt Blue", hex: "#3b82f6" },
  { name: "Vapor Cyan", hex: "#06d6e0" },
  { name: "Matrix Mint", hex: "#10b981" },
];

const BG_PRESETS = [
  { id: "nebula", label: "Туманность" },
  { id: "waves", label: "GX Волны" },
  { id: "grid", label: "Кибер-сетка" },
  { id: "obsidian", label: "Обсидиан" },
];

export function ThemePanelView({ config, onChangeConfig }: ThemePanelViewProps) {
  const handleCustomBgUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onChangeConfig({
          ...config,
          backgroundPreset: "custom",
          customBgDataUrl: reader.result,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="h-full flex flex-col p-6 overflow-y-auto space-y-5">
      <div>
        <h2 className="text-xl font-bold text-white tracking-tight">
          Простая настройка и темы
        </h2>
        <p className="text-xs text-zinc-400 mt-0.5">
          Выбранный акцент и фон применяются сразу и к панели RocketOne, и к новым окнам браузера Camoufox
        </p>
      </div>

      {/* Accent Color Swatches (Opera GX style 2x5 grid) */}
      <div className="p-5 rounded-2xl bg-[#121418]/90 border border-zinc-800 space-y-3.5 max-w-xl">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Palette className="w-4 h-4 gx-accent-text" />
          Цветовая палитра
        </div>

        <div className="grid grid-cols-5 gap-2.5">
          {ACCENT_SWATCHES.map((swatch) => {
            const active =
              config.accentColor.toLowerCase() === swatch.hex.toLowerCase();
            return (
              <button
                key={swatch.hex}
                type="button"
                title={swatch.name}
                onClick={() =>
                  onChangeConfig({ ...config, accentColor: swatch.hex })
                }
                className={`h-11 rounded-lg flex items-center justify-center transition cursor-pointer gx-chamfer ${
                  active ? "ring-2 ring-white scale-[1.03]" : "opacity-85 hover:opacity-100"
                }`}
                style={{ backgroundColor: swatch.hex }}
              >
                {active && (
                  <span className="w-5 h-5 rounded-full bg-black/55 flex items-center justify-center">
                    <Check className="w-3.5 h-3.5 text-white" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Background Presets + Custom Wallpaper */}
      <div className="p-5 rounded-2xl bg-[#121418]/90 border border-zinc-800 space-y-3.5 max-w-xl">
        <div className="text-sm font-semibold text-white">Фоновый рисунок</div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {BG_PRESETS.map((bg) => {
            const active = config.backgroundPreset === bg.id;
            return (
              <button
                key={bg.id}
                type="button"
                onClick={() =>
                  onChangeConfig({ ...config, backgroundPreset: bg.id })
                }
                className={`px-3 py-4 rounded-xl text-xs font-medium border transition cursor-pointer ${
                  active
                    ? "gx-accent-border gx-accent-soft text-white"
                    : "bg-[#0c0e11] border-zinc-800 text-zinc-400 hover:text-white"
                }`}
              >
                {bg.label}
              </button>
            );
          })}
        </div>

        <div className="pt-1 flex items-center gap-3">
          <label className="px-4 py-2 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition cursor-pointer flex items-center gap-2">
            <ImagePlus className="w-4 h-4 gx-accent-text" />
            Загрузить свой фон
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleCustomBgUpload}
            />
          </label>
          {config.backgroundPreset === "custom" && (
            <span className="text-xs gx-accent-text">Свой фон активен</span>
          )}
        </div>
      </div>
    </div>
  );
}
