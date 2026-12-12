import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ProfileMenuPopup } from "./components/ProfileMenuPopup";
import "./index.css";

const popupMode = new URLSearchParams(window.location.search).get("popup");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {popupMode === "profile-menu" ? <ProfileMenuPopup /> : <App />}
  </React.StrictMode>
);
