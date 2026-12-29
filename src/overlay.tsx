import React from "react";
import ReactDOM from "react-dom/client";
import OverlayApp from "./components/overlay/OverlayApp";
import { setDesignHost } from "@conduit/design-system";
import { bootIconPack } from "@conduit/design-system/icons";
import { conduitHost } from "./lib/designHost";
import "./index.css";

setDesignHost(conduitHost);
void bootIconPack();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <OverlayApp />
  </React.StrictMode>
);
