import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { setDesignHost } from "@conduit/design-system";
import { bootIconPack } from "@conduit/design-system/icons";
import { installConnectionHistoryRecorder } from "./lib/connectionHistoryRecorder";
import { conduitHost } from "./lib/designHost";
import { installTitleBar } from "./lib/titleBar";
import "./index.css";

setDesignHost(conduitHost);
void bootIconPack();
installConnectionHistoryRecorder();
installTitleBar();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
