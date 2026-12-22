import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { invoke } from "../../lib/electron";
import { DEFAULT_SCHEME } from "../../lib/schemes";
import SettingsNav from "./SettingsNav";
import { settingsPageTitle } from "./settingsPages";
import GeneralTab from "./tabs/GeneralTab";
import AppearanceTab from "./tabs/AppearanceTab";
import SessionTerminalTab from "./tabs/SessionTerminalTab";
import SessionSshTab from "./tabs/SessionSshTab";
import SessionRdpTab from "./tabs/SessionRdpTab";
import SessionWebTab from "./tabs/SessionWebTab";
import AiTab from "./tabs/AiTab";
import MemoryTab from "./tabs/MemoryTab";
import BackupTab from "./tabs/BackupTab";
import PhoneTab from "./tabs/PhoneTab";
import SecurityTab from "./tabs/SecurityTab";
import SyncTab from "./tabs/SyncTab";
import TeamSettingsTab from "./TeamSettingsTab";
import AccountTab from "./tabs/AccountTab";
import VaultsTab from "./tabs/VaultsTab";
import SettingsVaultPicker from "./vaults/SettingsVaultPicker";
import { VAULT_PAGES, firstSettingsVault } from "./vaults/settingsVault";
import { namedOpenVaults } from "../vault-panel/named-vaults";
import { useVaultStore } from "../../stores/vaultStore";
import type { Settings, SettingsTab } from "./SettingsHelpers";
import { HARDCODED_RDP_DEFAULTS, HARDCODED_WEB_DEFAULTS, HARDCODED_TERMINAL_DEFAULTS, HARDCODED_SSH_DEFAULTS, currentTab } from "./SettingsHelpers";
import { useSettingsStore } from "../../stores/settingsStore";
import { useSessionStore } from "../../stores/sessionStore";
import { useEntryStore } from "../../stores/entryStore";
import { DEFAULT_ICON_PACK } from "../../lib/icons";
import { Button, Callout, Dialog, DialogFooter, DialogHeader, PageHeader } from "../ui";
import type { ThemeChangeDetail } from "../../lib/appearance/useAppearance";
import { mergeChangedSettings } from "./settings-merge";
import { errorText } from "../../lib/errorText";
import ConfirmDialog from "../common/ConfirmDialog";
import { toast } from "../common/Toast";

export type { SettingsTab } from "./SettingsHelpers";

/** Today's max-w-3xl (spec 4.8, D-18). */
const SETTINGS_WIDTH = 768;

/** The body grows with the window, so a long tab shows more of itself on a tall screen. */
const SETTINGS_BODY_HEIGHT = "h-[clamp(500px,70vh,720px)]";

const NO_VAULT_OPEN = "No vault is open. Open a vault to change its settings.";

interface SettingsDialogProps {
  onClose: () => void;
  initialTab?: SettingsTab;
  /** The open vault the Security, Backup and Sync pages start on (a vault row's "Vault settings..."). */
  initialVaultId?: string | null;
}

function dispatchThemeChange(settings: Settings): void {
  const detail: ThemeChangeDetail = {
    theme: settings.theme,
    colorScheme: settings.color_scheme,
    iconPack: settings.icon_pack,
  };
  document.dispatchEvent(new CustomEvent("conduit:theme-change", { detail }));
}

async function saveChangedSettings(edited: Settings, original: Settings | null): Promise<void> {
  const fresh = await invoke<Settings>("settings_get");
  const note = await invoke<{ title: string; message: string } | null>("settings_save", { settings: mergeChangedSettings(fresh, original, edited) });
  if (note) toast.warning(note.title, { message: note.message, persistent: true });
}

/** Pages of status and actions: everything on them acts at once, so there is nothing for Save to write. */
const FORMLESS_TABS: ReadonlySet<SettingsTab> = new Set<SettingsTab>(["memory", "security", "backup", "sync", "remotes", "team", "account"]);

// Only the RDP defaults: an icon pack, scheme or theme being previewed stays unsaved, so Cancel still reverts it.
async function saveRdpDefaults(rdp: Settings["session_defaults_rdp"]): Promise<void> {
  const fresh = await invoke<Settings>("settings_get");
  await invoke("settings_save", { settings: { ...fresh, session_defaults_rdp: rdp } });
}

/**
 * The vault the per-vault pages show: picked at the top of them, and brought to front when picked,
 * so the sync screens and the backup and sync indicators follow the same vault.
 */
function useSettingsVault(initialVaultId: string | null | undefined) {
  const openVaults = useVaultStore((s) => s.openVaults);
  const activeVaultId = useVaultStore((s) => s.activeVaultId);
  const vaults = useMemo(() => namedOpenVaults(openVaults), [openVaults]);
  const [picked, setPicked] = useState<string | null>(() => firstSettingsVault(vaults, initialVaultId, activeVaultId));
  const vault = vaults.find((v) => v.id === picked) ?? vaults.find((v) => v.id === firstSettingsVault(vaults, null, activeVaultId)) ?? null;
  const vaultId = vault?.id ?? null;
  useEffect(() => {
    if (vaultId !== null && vaultId !== useVaultStore.getState().activeVaultId) void useVaultStore.getState().activateVault(vaultId);
  }, [vaultId]);
  return { vaults, vault, pick: setPicked };
}

export default function SettingsDialog({ onClose, initialTab, initialVaultId }: SettingsDialogProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(currentTab(initialTab ?? "general"));
  const { vaults, vault, pick } = useSettingsVault(initialVaultId);
  const [settings, setSettings] = useState<Settings>({
    theme: "system",
    color_scheme: DEFAULT_SCHEME,
    icon_pack: DEFAULT_ICON_PACK,
    default_shell: "default",
    ai_mode: "api",
    cli_agent: "claude",
    cli_font_size: 13,
    default_working_directory: null,
    ui_scale: 1,
    default_web_engine: "auto",
    session_defaults_rdp: { ...HARDCODED_RDP_DEFAULTS },
    session_defaults_web: { ...HARDCODED_WEB_DEFAULTS },
    session_defaults_terminal: { ...HARDCODED_TERMINAL_DEFAULTS },
    session_defaults_ssh: { ...HARDCODED_SSH_DEFAULTS },
    personal_sync_enabled: true,
    vault_idle_lock_minutes: 0,
    allow_external_agents: false,
    external_agent_mode: "ask_for_changes",
  });
  const originalSettingsRef = useRef<Settings | null>(null);
  const changed = originalSettingsRef.current !== null && JSON.stringify(settings) !== JSON.stringify(originalSettingsRef.current);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const loaded = await invoke<Settings>("settings_get");
        setSettings(loaded);
        originalSettingsRef.current = { ...loaded };
      } catch (err) {
        console.error("Failed to load settings:", err);
      }
    };
    loadSettings();
  }, []);

  // Locking Full auto moves external agents out of it at once, in the saved settings and so in this form.
  useEffect(
    () =>
      useSettingsStore.subscribe((now, before) => {
        const original = originalSettingsRef.current;
        if (now.fullAutoAllowed || !before.fullAutoAllowed || original === null) return;
        const moved = (s: Settings): Settings => (s.external_agent_mode === "full_auto" ? { ...s, external_agent_mode: "ask_for_changes" } : s);
        originalSettingsRef.current = moved(original);
        setSettings(moved);
      }),
    [],
  );

  const handleSave = async () => {
    setIsSaving(true);
    setError(null);

    try {
      await saveChangedSettings(settings, originalSettingsRef.current);

      // Refresh the cached session defaults store
      await useSettingsStore.getState().refresh();

      // Apply the saved appearance
      dispatchThemeChange(settings);

      onClose();
    } catch (err) {
      setError(errorText(err, "Failed to save settings"));
    } finally {
      setIsSaving(false);
    }
  };

  const handleCancel = useCallback(() => {
    // Revert live-previewed scheme to what it was on dialog open
    if (originalSettingsRef.current) {
      dispatchThemeChange(originalSettingsRef.current);
      // Revert live-previewed UI scale
      window.electron?.send?.("set-zoom-factor", originalSettingsRef.current.ui_scale ?? 1);
    }
    onClose();
  }, [onClose]);

  const requestCancel = useCallback(() => {
    if (changed) setConfirmDiscard(true);
    else handleCancel();
  }, [changed, handleCancel]);

  /** Immediately save the RDP display scale and reconnect active RDP sessions (used by display scale slider) */
  const handleApplyDisplayScale = useCallback(async (updatedSettings: Settings) => {
    setSettings(updatedSettings);
    const rdp = updatedSettings.session_defaults_rdp;
    try {
      await saveRdpDefaults(rdp);
      if (originalSettingsRef.current) originalSettingsRef.current = { ...originalSettingsRef.current, session_defaults_rdp: rdp };
      await useSettingsStore.getState().refresh();
      // Reconnect all active RDP sessions in the background
      const rdpSessions = useSessionStore.getState().sessions.filter(
        (s) => s.type === "rdp" && s.status === "connected" && s.entryId
      );
      for (const s of rdpSessions) {
        useEntryStore.getState().reconnectRdpSession(s.entryId!);
      }
    } catch (err) {
      console.error("Failed to apply display scale:", err);
    }
  }, []);

  const vaultPage = VAULT_PAGES.has(activeTab);

  const renderTab = () => {
    switch (activeTab) {
      case "general":
        return <GeneralTab settings={settings} setSettings={setSettings} onClose={onClose} onNavigate={setActiveTab} />;
      case "appearance":
        return <AppearanceTab settings={settings} setSettings={setSettings} onClose={onClose} />;
      case "vaults":
        return <VaultsTab settings={settings} setSettings={setSettings} onClose={onClose} />;
      case "security":
        return <SecurityTab key={vault?.id} vault={vault} />;
      case "sessions/terminal":
        return <SessionTerminalTab settings={settings} setSettings={setSettings} onClose={onClose} />;
      case "sessions/ssh":
        return <SessionSshTab settings={settings} setSettings={setSettings} onClose={onClose} />;
      case "sessions/rdp":
        return <SessionRdpTab settings={settings} setSettings={setSettings} onClose={onClose} onApplyDisplayScale={handleApplyDisplayScale} />;
      case "sessions/web":
        return <SessionWebTab settings={settings} setSettings={setSettings} onClose={onClose} />;
      case "ai/agent":
        return <AiTab settings={settings} setSettings={setSettings} onClose={onClose} />;
      case "memory":
        return <MemoryTab />;
      case "backup":
        return <BackupTab key={vault?.id} vault={vault} />;
      case "sync":
        return <SyncTab key={vault?.id} vault={vault} />;
      case "remotes":
        return <PhoneTab onClose={onClose} />;
      case "team":
        return <TeamSettingsTab />;
      case "account":
        return <AccountTab onClose={onClose} />;
      default:
        return null;
    }
  };

  return (
    <Dialog open onClose={requestCancel} title="Settings" width={SETTINGS_WIDTH} layout="custom" data-cv-settings="">
      <DialogHeader />
      <div data-cv-settings-body="" className={`flex min-h-0 border-y border-divider ${SETTINGS_BODY_HEIGHT}`}>
        <SettingsNav activeTab={activeTab} onTabChange={setActiveTab} />
        <div className="min-w-0 flex-1 overflow-y-auto p-6 text-body text-ink-secondary">
          <PageHeader
            title={settingsPageTitle(activeTab)}
            meta={vaultPage && vaults.length === 0 ? NO_VAULT_OPEN : undefined}
            actions={vaultPage ? <SettingsVaultPicker vaults={vaults} value={vault?.id ?? null} onChange={pick} /> : undefined}
            className="mb-6"
          />
          {renderTab()}
          {error && (
            <Callout tone="danger" className="mt-6">
              {error}
            </Callout>
          )}
        </div>
      </div>
      <DialogFooter divided>
        {FORMLESS_TABS.has(activeTab) && !changed ? (
          <Button variant="primary" onClick={requestCancel}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="secondary" onClick={requestCancel}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleSave} loading={isSaving} loadingLabel="Saving...">
              Save
            </Button>
          </>
        )}
      </DialogFooter>
      {confirmDiscard && (
        <ConfirmDialog
          title="Discard your changes?"
          message="You changed settings here and have not saved them."
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          variant="danger"
          layer="stacked"
          closeOnEscape
          onConfirm={() => {
            setConfirmDiscard(false);
            handleCancel();
          }}
          onCancel={() => setConfirmDiscard(false)}
        />
      )}
    </Dialog>
  );
}
