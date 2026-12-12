import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ProfileMenuPopup } from "./components/ProfileMenuPopup";
import { TabContextMenuPopup } from "./components/TabContextMenuPopup";
import "./index.css";

const popupMode = new URLSearchParams(window.location.search).get("popup");

// Disable raw WebView2 browser context menu ("Назад / Обновить / Печать...") on the RocketOne shell UI
window.addEventListener("contextmenu", (e) => {
  const target = e.target as HTMLElement | null;
  const tag = target?.tagName?.toLowerCase();
  if (tag === "input" || tag === "textarea" || target?.isContentEditable) {
    return;
  }
  e.preventDefault();
});

// Prevent accidental WebView2 shell reloads/saves/prints (inside Camoufox tabs these still work normally)
window.addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase();
  if (
    e.key === "F5" ||
    ((e.ctrlKey || e.metaKey) && (key === "r" || key === "p" || key === "s"))
  ) {
    e.preventDefault();
  }
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {popupMode === "profile-menu" ? (
      <ProfileMenuPopup />
    ) : popupMode === "tab-context-menu" ? (
      <TabContextMenuPopup />
    ) : (
      <App />
    )}
  </React.StrictMode>
);
