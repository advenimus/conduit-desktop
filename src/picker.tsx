import React from "react";
import ReactDOM from "react-dom/client";
import CredentialPickerApp from "./components/picker/CredentialPickerApp";
import { setDesignHost } from "@conduit/design-system";
import { bootIconPack } from "@conduit/design-system/icons";
import { conduitHost } from "./lib/designHost";
import "./index.css";

setDesignHost(conduitHost);
void bootIconPack();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <CredentialPickerApp />
  </React.StrictMode>
);
