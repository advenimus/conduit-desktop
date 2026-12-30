import { useState, useEffect, useLayoutEffect, useCallback, useRef, type CSSProperties } from "react";
import { invoke } from "../../lib/electron";
import { KeyIcon } from "@conduit/design-system/icons";
import type { CredentialDto } from "../../types/credential";
import WindowToasts from "../common/WindowToasts";
import { IconButton, Spinner } from "@conduit/design-system";
import PickerUnlock from "./PickerUnlock";
import PickerCredentialList from "./PickerCredentialList";
import PickerCredentialDetail from "./PickerCredentialDetail";
import { vaultInvoke } from "../../lib/vaultInvoke";
import { useVaultStore } from "../../stores/vaultStore";
import { namedOpenVaults } from "../vault-panel/named-vaults";
import type { ListedLogin, PickerCredential } from "./pickerCredential";

type View = "loading" | "unlock" | "list" | "detail";

const DRAG_REGION = { WebkitAppRegion: "drag" } as CSSProperties;
const NO_DRAG_REGION = { WebkitAppRegion: "no-drag" } as CSSProperties;

/** Every unlocked vault's logins, each tagged with its vault; null when no vault is unlocked. */
async function loginsOfOpenVaults(): Promise<PickerCredential[] | null> {
  await useVaultStore.getState().refreshOpenVaults();
  const vaults = namedOpenVaults(useVaultStore.getState().openVaults).filter((v) => v.unlocked);
  if (vaults.length === 0) return null;
  const lists = await Promise.all(
    vaults.map(async (v) => {
      try {
        const list = await vaultInvoke<ListedLogin[]>("credential_list", {}, v.id);
        return list.map((c): PickerCredential => ({ ...c, vaultId: v.id, vaultName: v.name }));
      } catch {
        return [];
      }
    }),
  );
  return lists.flat();
}

export default function CredentialPickerApp() {
  const [view, setView] = useState<View>("loading");
  const [credentials, setCredentials] = useState<PickerCredential[]>([]);
  const [selectedCredential, setSelectedCredential] = useState<CredentialDto | null>(null);
  const [vaultExists, setVaultExists] = useState(true);

  /** The vault the shown login came from. */
  const shownVault = useRef<string | null>(null);

  // Logins of every unlocked vault; the unlock screen only when none is unlocked (the vault file last opened).
  const loadCredentials = useCallback(async () => {
    try {
      const logins = await loginsOfOpenVaults();
      if (logins !== null) {
        setCredentials(logins);
        setView((v) => (v === "detail" ? v : "list"));
        return;
      }
      setCredentials([]);
      setSelectedCredential(null);
      const filePath = await invoke<string>("vault_get_path");
      setVaultExists(await invoke<boolean>("vault_exists", { filePath }));
      setView("unlock");
    } catch {
      setView("unlock");
    }
  }, []);

  useEffect(() => {
    void loadCredentials();
  }, [loadCredentials]);

  // The window is shown again by the shortcut: vaults may have opened or locked since.
  useEffect(() => {
    const reload = () => void loadCredentials();
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [loadCredentials]);

  // Escape to close. A layout effect, so a key pressed right after a view change never reaches the previous view's handler.
  useLayoutEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (view === "detail") {
          setSelectedCredential(null);
          setView("list");
        } else {
          invoke("picker_close");
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [view]);

  const handleSelectCredential = async (id: string, vaultId: string) => {
    try {
      const cred = await vaultInvoke<CredentialDto>("credential_get", { id }, vaultId);
      shownVault.current = vaultId;
      setSelectedCredential(cred);
      setView("detail");
    } catch {
      // ignore
    }
  };

  const handleBack = () => {
    setSelectedCredential(null);
    setView("list");
  };

  const handleUnlocked = () => {
    loadCredentials();
  };

  const handleClose = () => {
    invoke("picker_close");
  };

  const handleShowMain = () => {
    invoke("picker_show_main");
  };

  return (
    // The window is see-through and this draws its shape: round like a dialog, and square on Windows as its windows are.
    <div className="on-overlay relative flex h-screen w-screen select-none flex-col overflow-hidden rounded-dialog border border-overlay-line bg-overlay text-ink [[data-os=windows]_&]:rounded-none">
      <WindowToasts />
      {/* As high as the app's own top bar, and draggable like it. */}
      <div className="flex h-tabstrip shrink-0 items-center justify-between border-b border-hairline px-3" style={DRAG_REGION}>
        <div className="flex items-center gap-2 text-body font-semibold">
          <KeyIcon size={16} className="text-ink-muted" />
          Credential picker
        </div>
        {/* Its drawing, and not the box around it, ends on the window's right edge line. */}
        <IconButton icon="close" label="Close" onClick={handleClose} style={NO_DRAG_REGION} className="-mr-1.5" />
      </div>

      {/* Content */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {view === "loading" && (
          <div className="flex h-full items-center justify-center">
            <Spinner size={24} className="text-ink-muted" />
          </div>
        )}
        {view === "unlock" && (
          <PickerUnlock
            vaultType="personal"
            vaultExists={vaultExists}
            onUnlocked={handleUnlocked}
            onShowMain={handleShowMain}
          />
        )}
        {view === "list" && (
          <PickerCredentialList
            credentials={credentials}
            onSelect={handleSelectCredential}
          />
        )}
        {view === "detail" && selectedCredential && (
          <PickerCredentialDetail
            credential={selectedCredential}
            listed={credentials.find((c) => c.id === selectedCredential.id && c.vaultId === shownVault.current)}
            vaultId={shownVault.current}
            onBack={handleBack}
          />
        )}
      </div>
    </div>
  );
}
