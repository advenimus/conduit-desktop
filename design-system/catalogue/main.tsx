// The catalogue of every part: `npm run design`. Never part of the app.
import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { bootIconPack } from "../icons";
import "./catalogue.css";

/** The app marks the system it runs on, which picks the fonts; here the browser tells. */
function systemName(): "macos" | "windows" | "linux" {
  if (/Mac/.test(navigator.userAgent)) return "macos";
  return /Win/.test(navigator.userAgent) ? "windows" : "linux";
}

document.documentElement.setAttribute("data-os", systemName());
void bootIconPack();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
