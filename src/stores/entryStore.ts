import { create } from "zustand";
import { invoke } from "../lib/electron";
import type { EntryMeta, EntryDetail, FolderData, ResolvedCredential, EntryType, RdpEntryConfig, WebEntryConfig } from "../types/entry";
import { releaseSession, useSessionStore } from "./sessionStore";
import { seePlansToastAction } from "../lib/plans";
import { useSettingsStore } from "./settingsStore";
import { useVaultStore } from "./vaultStore";
import { useAuthStore } from "./authStore";
import { lockedConnectionIds, useTierStore } from "./tierStore";
import { resolveRdpConfig, resolveWebConfig } from "../lib/resolveConfig";
import { describeGatewayAddress, gatewayIdOf, isRdGateway } from "../lib/rdpGateway";
import { toast } from "../components/common/Toast";
import { disposeTerminalEntry } from "../components/sessions/TerminalView";
import { errorText } from "../lib/errorText";
import { isHiddenEntry } from "../lib/kb";
import { entriesVaultId } from "./entryVault";
import { vaultInvoke } from "../lib/vaultInvoke";
import { isUnreportedId } from "./open-vault-list";
import { NO_ENTRIES, ownsTopLevel, patchVaultEntries, vaultEntriesOf, type VaultEntries, type VaultEntriesShape } from "./vault-entries";

export { vaultEntriesOf, type VaultEntries } from "./vault-entries";

/**
 * Map UI quality setting to RDP performance mode.
 * - best: Minimal performance optimizations (wallpaper disabled only)
 * - good: Balanced (wallpaper, window drag, animations disabled)
 * - low: Maximum performance (all visual effects disabled)
 */
function mapQualityToPerformanceMode(quality: "best" | "good" | "low"): "best" | "balanced" | "fast" {
  switch (quality) {
    case "best": return "best";
    case "good": return "balanced";
    case "low": return "fast";
  }
}

/**
 * Compute RDP connection dimensions and DPI scale factors.
 *
 * When enableHighDpi is set and the display has a devicePixelRatio > 1,
 * "match_window" mode sends physical pixel dimensions (e.g., 2560x1600 on
 * a 2x Retina display) and tells the RDP server the client's DPI. For
 * fixed/custom resolutions, only the scale factor is set (resolution unchanged).
 */
function computeRdpDimensions(rdpCfg: RdpEntryConfig, contentEl: Element | null): {
  width: number;
  height: number;
  desktopScaleFactor: number;
  deviceScaleFactor: number;
  effectiveHighDpi: boolean;
} {
  const dpr = window.devicePixelRatio || 1;
  // Auto-detect: enable HiDPI on Retina displays unless explicitly disabled
  const enableHighDpi = rdpCfg.enableHighDpi !== false && dpr > 1;

  let w: number, h: number;
  if (rdpCfg.resolution === "match_window") {
    w = contentEl?.clientWidth ?? (window.innerWidth - 250);
    h = contentEl?.clientHeight ?? (window.innerHeight - 40);

    // On HiDPI displays, send physical pixel dimensions for sharp rendering
    if (enableHighDpi && dpr > 1) {
      w = Math.round(w * dpr);
      h = Math.round(h * dpr);
    }
  } else if (rdpCfg.resolution === "custom") {
    w = rdpCfg.customWidth ?? 1920;
    h = rdpCfg.customHeight ?? 1080;
  } else {
    const [pw, ph] = rdpCfg.resolution.split("x").map(Number);
    w = pw;
    h = ph;
  }

  // Apply user display scale (> 1.0 = fewer pixels = bigger objects)
  const displayScale = useSettingsStore.getState().sessionDefaultsRdp.displayScale ?? 1.0;
  if (displayScale !== 1.0) {
    w = Math.round(w / displayScale);
    h = Math.round(h / displayScale);
  }

  // Ensure even dimensions, minimum 800x600
  w = Math.max(800, w - (w % 2));
  h = Math.max(600, h - (h % 2));

  // Compute scale factors
  let desktopScaleFactor = 100;
  let deviceScaleFactor = 100;
  if (enableHighDpi && dpr > 1) {
    desktopScaleFactor = Math.min(500, Math.max(100, Math.round(dpr * 100)));
    if (dpr <= 1.2) {
      deviceScaleFactor = 100;
    } else if (dpr <= 1.6) {
      deviceScaleFactor = 140;
    } else {
      deviceScaleFactor = 180;
    }
  }

  return { width: w, height: h, desktopScaleFactor, deviceScaleFactor, effectiveHighDpi: enableHighDpi };
}

/** Entry responses after a save that turned !!value!! into encrypted secrets. */
type SavedEntry = EntryMeta & { secrets_converted?: number };

function splitHidden(all: EntryMeta[]): { entries: EntryMeta[]; hiddenEntries: EntryMeta[] } {
  const entries: EntryMeta[] = [];
  const hiddenEntries: EntryMeta[] = [];
  for (const e of all) (isHiddenEntry(e) ? hiddenEntries : entries).push(e);
  return { entries, hiddenEntries };
}

function withoutHiddenDescendants(hidden: EntryMeta[], rootId: string): EntryMeta[] {
  const doomed = new Set([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of hidden) {
      if (e.parent_entry_id && doomed.has(e.parent_entry_id) && !doomed.has(e.id)) {
        doomed.add(e.id);
        grew = true;
      }
    }
  }
  return hidden.filter((e) => !doomed.has(e.id));
}

function announceConverted(count: number | undefined): void {
  if (count) toast.success(count === 1 ? "1 secret encrypted" : `${count} secrets encrypted`);
}

interface EntryState extends VaultEntriesShape {
  /** Entries shown in lists. Knowledge articles and embedded secrets are in hiddenEntries. */
  entries: EntryMeta[];
  hiddenEntries: EntryMeta[];
  folders: FolderData[];
  /** Every other open vault's lists, by the main process's vault id. */
  byVault: Record<string, VaultEntries>;
  shownVaultId: string | null;
  selectedEntryIds: Set<string>;
  /** The vault the selected items are in; null for the vault in front. */
  selectionVaultId: string | null;
  /** Derived: returns the single ID when exactly 1 item selected, else null */
  selectedEntryId: string | null;

  // Actions: a trailing vaultId names the entry's own vault; without one the vault in front.
  /** Reloads the lists of every open vault. */
  loadAll: () => Promise<void>;
  createEntry: (params: {
    name: string;
    entry_type: EntryType;
    folder_id?: string | null;
    parent_entry_id?: string | null;
    host?: string | null;
    port?: number | null;
    credential_id?: string | null;
    username?: string | null;
    password?: string | null;
    domain?: string | null;
    private_key?: string | null;
    icon?: string | null;
    color?: string | null;
    config?: Record<string, unknown>;
    tags?: string[];
    notes?: string | null;
    credential_type?: string | null;
    totp_secret?: string | null;
  }) => Promise<EntryMeta | null>;
  getEntry: (id: string, vaultId?: string | null) => Promise<EntryDetail>;
  updateEntry: (id: string, updates: Partial<EntryMeta> & { password?: string | null; private_key?: string | null; totp_secret?: string | null }, vaultId?: string | null) => Promise<EntryMeta | null>;
  deleteEntry: (id: string, vaultId?: string | null) => Promise<void>;
  duplicateEntry: (id: string, vaultId?: string | null) => Promise<EntryMeta | null>;
  moveEntry: (id: string, folderId: string | null) => Promise<void>;
  /** Nest entry `id` under `parentEntryId`. Clears any folder parent. */
  nestEntryUnder: (id: string, parentEntryId: string) => Promise<void>;
  resolveCredential: (id: string, vaultId?: string | null) => Promise<ResolvedCredential | null>;

  createFolder: (name: string, parentId?: string | null, icon?: string | null, color?: string | null) => Promise<FolderData | null>;
  updateFolder: (id: string, updates: { name?: string; parent_id?: string | null; sort_order?: number; icon?: string | null; color?: string | null }, vaultId?: string | null) => Promise<FolderData | null>;
  deleteFolder: (id: string, vaultId?: string | null) => Promise<void>;
  moveFolder: (id: string, parentId: string | null) => Promise<void>;

  setSelectedEntry: (id: string | null, vaultId?: string | null) => void;
  toggleSelectedEntry: (id: string, vaultId?: string | null) => void;
  clearSelection: () => void;
  /**
   * Bulk-move entries. Pass either `folder_id` (move into a folder, or null for root)
   * or `parent_entry_id` (nest under another entry). Setting parent_entry_id clears
   * folder_id and vice versa.
   */
  moveEntries: (
    ids: string[],
    target: { folder_id?: string | null; parent_entry_id?: string | null },
    vaultId?: string | null,
  ) => Promise<{ moved: number; failed: number }>;
  moveFolders: (ids: string[], parentId: string | null, vaultId?: string | null) => Promise<{ moved: number; failed: number }>;
  openEntry: (id: string, vaultId?: string | null) => Promise<void>;
  openEntryWithCredential: (id: string, credentialId: string, vaultId?: string | null) => Promise<void>;
  reconnectSession: (sessionId: string) => Promise<void>;
  reconnectRdpSession: (entryId: string) => Promise<void>;
}

interface ConnectAttempt {
  /** Only fresh opens compete for the same entry. Existing tabs may reconnect independently. */
  openingEntryId?: string;
  /** Open All can start the next entry while the desktop is still connecting. */
  background?: Promise<void>;
}

// The latest connect of each tab. A closed tab drops its own, so its entry can be opened again and the old connect knows.
const attempts = new Map<string, ConnectAttempt>();

useSessionStore.subscribe((state, prev) => {
  if (state.sessions === prev.sessions) return;
  const open = new Set((state.sessions ?? []).map((s) => s.id));
  for (const { id } of prev.sessions ?? []) if (!open.has(id)) attempts.delete(id);
});

export const isConnectInFlight = (tabId: string): boolean => attempts.has(tabId);

function toastEntryLocked(): void {
  toast.error("This entry is locked on your plan", { actions: [seePlansToastAction] });
}

/** The vault in front, once the main process has reported it. */
function frontVaultId(): string | null {
  const id = useVaultStore.getState().activeVaultId;
  return id !== null && !isUnreportedId(id) ? id : null;
}

/** The vault a call names: the one given, else the vault in front. */
function targetVault(vaultId: string | null | undefined): Promise<string | null> {
  return vaultId !== undefined ? Promise.resolve(vaultId) : entriesVaultId();
}

function listsOf(vaultId: string | null | undefined): VaultEntries {
  return vaultEntriesOf(useEntryStore.getState(), vaultId ?? null, frontVaultId());
}

/** Plan limits lock connections per vault; the tier store holds the lock of the lists on screen. */
function isLockedIn(vaultId: string | null | undefined, id: string): boolean {
  const tier = useTierStore.getState();
  if (ownsTopLevel(useEntryStore.getState(), vaultId ?? null, frontVaultId())) return tier.isEntryLocked(id);
  return lockedConnectionIds(listsOf(vaultId).entries, tier.maxConnections).has(id);
}

/** One vault's entry and folder lists, or null when the main process refused them. */
async function readVault(vaultId: string | null): Promise<VaultEntries | null> {
  try {
    const [entries, folders] = await Promise.all([
      vaultInvoke<EntryMeta[]>("entry_list", {}, vaultId),
      vaultInvoke<FolderData[]>("folder_list", {}, vaultId),
    ]);
    return { ...splitHidden(entries), folders };
  } catch (err) {
    console.error("Failed to load entries/folders:", err);
    return null;
  }
}

/** Derive selectedEntryId from a set: single item → its ID, otherwise null */
function deriveSingleId(ids: Set<string>): string | null {
  return ids.size === 1 ? ids.values().next().value! : null;
}

/** What the RDP connecting and error screens show about the entry's gateway. */
function rdpGatewayMetadata(gatewayId: string | undefined, entries: EntryMeta[]) {
  const gateway = gatewayId ? entries.find((e) => e.id === gatewayId && isRdGateway(e)) : undefined;
  return {
    gatewayId: gatewayId ?? null,
    gatewayName: gateway?.name ?? null,
    gatewayHost: gateway ? describeGatewayAddress(gateway.config) || null : null,
  };
}

/**
 * Adds or reuses the tab `tabId` and invokes the protocol-specific IPC for SSH/RDP/VNC/Web. Resolves to the tab's
 * id, which a new SSH or web session changes.
 * `credentialId` is a stored login the user picked; only its id crosses IPC.
 */
async function connectEntry(
  entry: EntryMeta,
  sessionStore: ReturnType<typeof useSessionStore.getState>,
  vaultId: string | null,
  tabId: string,
  attempt: ConnectAttempt,
  closedSince: () => boolean,
  credentialId?: string,
): Promise<string> {
  const picked = credentialId ? { credentialId } : {};
  // A remote desktop or VNC session goes by its tab's id, which a tab opened since may hold for a session of its own.
  const releaseUnlessReopened = async (type: "rdp" | "vnc") => {
    if (!useSessionStore.getState().sessions.some((s) => s.id === tabId)) await releaseSession(tabId, type);
  };

  if (entry.entry_type === "document") {
    sessionStore.addSession({
      id: tabId, type: "document", title: entry.name,
      status: "connected", entryId: entry.id, vaultId,
    });
    return tabId;
  }

  if (entry.entry_type === "command") {
    sessionStore.addSession({
      id: tabId, type: "command", title: entry.name,
      status: "connecting", entryId: entry.id, vaultId,
    });
    return tabId;
  }

  if (entry.entry_type === "rdp") {
    sessionStore.addSession({
      id: tabId, type: "rdp", title: entry.name,
      status: "connecting", entryId: entry.id, vaultId,
    });

    const globalRdpDefaults = useSettingsStore.getState().sessionDefaultsRdp;
    const rdpCfg: RdpEntryConfig = resolveRdpConfig(entry.config as Partial<RdpEntryConfig>, globalRdpDefaults);
    // Only the id goes to the main process; it loads the gateway and its login from the vault.
    const gatewayId = gatewayIdOf(entry.config);
    const gatewayMeta = rdpGatewayMetadata(gatewayId, listsOf(vaultId).entries);
    sessionStore.updateSessionMetadata(tabId, gatewayMeta);
    const contentEl = document.querySelector('[data-content-area]');
    const { width: w, height: h, desktopScaleFactor, deviceScaleFactor, effectiveHighDpi } = computeRdpDimensions(rdpCfg, contentEl);

    // Only ids cross IPC: the main process reads the address and login from the vault.
    attempt.background = invoke<{ sessionId: string; width: number; height: number; mode: string }>("rdp_connect", {
      sessionId: tabId,
      hostname: rdpCfg.hostname,
      width: w, height: h,
      enableNla: rdpCfg.enableNla,
      sharedFolders: rdpCfg.sharedFolders?.length ? rdpCfg.sharedFolders : undefined,
      colorDepth: rdpCfg.colorDepth,
      performanceMode: mapQualityToPerformanceMode(rdpCfg.quality),
      enableBitmapCache: true,
      enableServerPointer: true,
      frameRate: 30,
      desktopScaleFactor,
      deviceScaleFactor,
      enableClipboard: rdpCfg.clipboard,
      gatewayId,
      vaultId,
      entryId: entry.id,
      ...picked,
    }).then(async (result) => {
      if (closedSince()) return releaseUnlessReopened("rdp");
      useSessionStore.getState().addSession({
        id: tabId, type: "rdp", title: entry.name,
        status: "connected", entryId: entry.id, vaultId,
        metadata: {
          rdpWidth: result.width, rdpHeight: result.height,
          rdpMode: result.mode, enableHighDpi: effectiveHighDpi,
          enableClipboard: rdpCfg.clipboard, ...gatewayMeta,
        },
      });
    }).catch((err) => {
      if (closedSince()) return;
      const msg = errorText(err, "Connection failed");
      useSessionStore.getState().updateSessionStatus(tabId, "disconnected", msg);
    });
    return tabId;
  }

  if (entry.entry_type === "vnc") {
    sessionStore.addSession({
      id: tabId, type: "vnc", title: entry.name,
      status: "connecting", entryId: entry.id, vaultId,
    });
    await invoke("vnc_connect", {
      sessionId: tabId,
      host: entry.host,
      port: entry.port ?? 5900,
      vaultId,
      entryId: entry.id,
      ...picked,
    });
    if (closedSince()) await releaseUnlessReopened("vnc");
    else sessionStore.updateSessionStatus(tabId, "connected");
    return tabId;
  }

  if (entry.entry_type === "ssh") {
    sessionStore.addSession({
      id: tabId, type: "ssh", title: entry.name,
      status: "connecting", entryId: entry.id, vaultId,
    });
    const entryConfig = entry.config as Record<string, unknown> | undefined;
    // Only ids cross IPC: the main process reads the address and login from the vault.
    const realSessionId = await invoke<string>("ssh_session_create", {
      sshAuthMethod: (entryConfig?.ssh_auth_method as string) ?? null,
      vaultId,
      entryId: entry.id,
      ...picked,
    });
    if (closedSince()) {
      await releaseSession(realSessionId, "ssh");
      return tabId;
    }
    sessionStore.replaceSessionId(tabId, realSessionId, { status: "connected" });
    return realSessionId;
  }

  if (entry.entry_type === "web") {
    sessionStore.addSession({
      id: tabId, type: "web", title: entry.name,
      status: "connecting", entryId: entry.id, vaultId,
    });
    const globalWebDefaults = useSettingsStore.getState().sessionDefaultsWeb;
    const resolvedWeb = resolveWebConfig(entry.config as Partial<WebEntryConfig>, globalWebDefaults);
    // Only ids cross IPC: the main process reads the entry's address from the vault.
    const realSessionId = await invoke<string>("web_session_create", {
      ignoreCertErrors: resolvedWeb.ignoreCertErrors,
      vaultId,
      entryId: entry.id,
      engine: resolvedWeb.engine,
    });
    if (closedSince()) {
      await releaseSession(realSessionId, "web");
      return tabId;
    }
    sessionStore.replaceSessionId(tabId, realSessionId, { status: "connected" });
    return realSessionId;
  }
  return tabId;
}

/** Connects the entry in a new or existing tab, leaving a failure on that tab. Resolves to the tab's id. */
async function connectInTab(entry: EntryMeta, vaultIdArg: string | null | undefined, existingTabId?: string, credentialId?: string): Promise<string> {
  if (!existingTabId) {
    for (const [id, pending] of attempts) if (pending.openingEntryId === entry.id) return id;
  }
  const temporary = entry.entry_type === "ssh" || entry.entry_type === "web";
  const tabId = existingTabId ?? (temporary ? crypto.randomUUID() : entry.id);
  if (isConnectInFlight(tabId)) return tabId;
  const attempt: ConnectAttempt = existingTabId ? {} : { openingEntryId: entry.id };
  attempts.set(tabId, attempt);
  const closedSince = () => attempts.get(tabId) !== attempt;
  const sessionStore = useSessionStore.getState();
  try {
    const vaultId = await targetVault(vaultIdArg);
    // A reconnect's tab can be closed already; connecting would bring it back.
    if (closedSince()) return tabId;
    return await connectEntry(entry, sessionStore, vaultId, tabId, attempt, closedSince, credentialId);
  } catch (err) {
    if (!closedSince()) sessionStore.updateSessionStatus(tabId, "disconnected", errorText(err, "Connection failed"));
    console.error("Failed to open entry:", err);
    return tabId;
  } finally {
    const finish = () => {
      if (!closedSince()) attempts.delete(tabId);
    };
    if (attempt.background) void attempt.background.finally(finish);
    else finish();
  }
}

export const useEntryStore = create<EntryState>((set, get) => ({
  entries: [],
  hiddenEntries: [],
  folders: [],
  byVault: {},
  shownVaultId: null,
  selectedEntryIds: new Set<string>(),
  selectedEntryId: null,
  selectionVaultId: null,

  loadAll: async () => {
    const vaults = useVaultStore.getState();
    // A locked vault in front lists nothing; other open vaults still do.
    const frontOpen = vaults.isUnlocked;
    const front = frontOpen ? await entriesVaultId() : null;
    const others = vaults.openVaults
      .filter((v) => v.unlocked && !isUnreportedId(v.id) && v.id !== front)
      .map((v) => v.id);
    const [shown, ...rest] = await Promise.all([frontOpen ? readVault(front) : Promise.resolve(NO_ENTRIES), ...others.map(readVault)]);
    set((state) => {
      const byVault: Record<string, VaultEntries> = {};
      others.forEach((id, i) => {
        byVault[id] = rest[i] ?? vaultEntriesOf(state, id, front);
      });
      return { ...(shown ?? vaultEntriesOf(state, front, front)), byVault, shownVaultId: front };
    });
  },

  createEntry: async (params) => {
    try {
      // Tier enforcement: check entry limit for non-credential types
      const { authMode } = useAuthStore.getState();
      if (authMode !== 'local' && params.entry_type !== 'credential' && params.entry_type !== 'document') {
        if (!useTierStore.getState().canCreateEntry()) {
          toast.error("Entry limit reached on your plan", { actions: [seePlansToastAction] });
          return null;
        }
      }

      const vaultId = await entriesVaultId();
      const { secrets_converted, ...entry } = await vaultInvoke<SavedEntry>("entry_create", { ...params }, vaultId);
      patchLists(vaultId, (l) => ({ entries: [...l.entries, entry] }));
      if (secrets_converted) {
        announceConverted(secrets_converted);
        void get().loadAll();
      }
      if (params.entry_type === "credential") {
        useVaultStore.getState().loadCredentials();
      }
      return entry;
    } catch (err) {
      console.error("Failed to create entry:", err);
      toast.error("Couldn't create the entry");
      return null;
    }
  },

  duplicateEntry: async (id, vaultIdArg) => {
    try {
      const vaultId = await targetVault(vaultIdArg);
      const entry = listsOf(vaultId).entries.find((e) => e.id === id);
      if (!entry) return null;

      const { authMode } = useAuthStore.getState();
      if (authMode !== 'local' && entry.entry_type !== 'credential' && entry.entry_type !== 'document') {
        if (!useTierStore.getState().canCreateEntry()) {
          toast.error("Entry limit reached on your plan", { actions: [seePlansToastAction] });
          return null;
        }
      }

      const newEntry = await vaultInvoke<EntryMeta>("entry_duplicate", { id }, vaultId);
      patchLists(vaultId, (l) => ({ entries: [...l.entries, newEntry] }));
      if (newEntry.entry_type === "credential") {
        useVaultStore.getState().loadCredentials();
      }
      return newEntry;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('TIER_LIMIT_REACHED')) {
        toast.error("Entry limit reached on your plan", { actions: [seePlansToastAction] });
      } else {
        console.error("Failed to duplicate entry:", err);
        toast.error("Failed to duplicate entry");
      }
      return null;
    }
  },

  getEntry: async (id, vaultId) => {
    return await vaultInvoke<EntryDetail>("entry_get", { id }, vaultId);
  },

  updateEntry: async (id, updates, vaultIdArg) => {
    try {
      const vaultId = await targetVault(vaultIdArg);
      const { secrets_converted, ...entry } = await vaultInvoke<SavedEntry>("entry_update", { id, ...updates }, vaultId);
      patchLists(vaultId, (l) => ({
        entries: l.entries.map((e) => (e.id === id ? entry : e)),
        hiddenEntries: l.hiddenEntries.map((e) => (e.id === id ? entry : e)),
      }));
      announceConverted(secrets_converted);
      // Saving text can create secrets or change which ones are in use; both live in hiddenEntries.
      if (secrets_converted || updates.notes !== undefined || updates.config !== undefined) void get().loadAll();
      if (entry.entry_type === "credential") {
        useVaultStore.getState().loadCredentials();
      }
      return entry;
    } catch (err) {
      console.error("Failed to update entry:", err);
      toast.error("Couldn't save the entry");
      return null;
    }
  },

  deleteEntry: async (id, vaultIdArg) => {
    try {
      const vaultId = await targetVault(vaultIdArg);
      await vaultInvoke("entry_delete", { id }, vaultId);
      patchLists(vaultId, (l) => {
        const deleted = l.entries.find((e) => e.id === id);

        // Promote direct children to the deleted entry's container so the local
        // tree mirrors the server-side reparent (vault.deleteEntry).
        const promotedFolderId = deleted?.parent_entry_id ? null : (deleted?.folder_id ?? null);
        const promotedParentEntryId = deleted?.parent_entry_id ?? null;

        const updatedEntries = l.entries
          .filter((e) => e.id !== id)
          .map((e) =>
            e.parent_entry_id === id
              ? { ...e, folder_id: promotedFolderId, parent_entry_id: promotedParentEntryId }
              : e,
          );

        return {
          entries: updatedEntries,
          // The server deletes an entry's articles and secrets with it, at any depth.
          hiddenEntries: withoutHiddenDescendants(l.hiddenEntries, id),
        };
      });
      set((state) => {
        const nextIds = new Set(state.selectedEntryIds);
        nextIds.delete(id);
        return { selectedEntryIds: nextIds, selectedEntryId: deriveSingleId(nextIds) };
      });
      useVaultStore.getState().loadCredentials();
    } catch (err) {
      console.error("Failed to delete entry:", err);
    }
  },

  moveEntry: async (id, folderId) => {
    try {
      const vaultId = await entriesVaultId();
      const entry = await vaultInvoke<EntryMeta>("entry_move", { id, folder_id: folderId }, vaultId);
      patchLists(vaultId, (l) => ({ entries: l.entries.map((e) => (e.id === id ? entry : e)) }));
    } catch (err) {
      console.error("Failed to move entry:", err);
    }
  },

  nestEntryUnder: async (id, parentEntryId) => {
    try {
      const vaultId = await entriesVaultId();
      const entry = await vaultInvoke<EntryMeta>("entry_move", { id, parent_entry_id: parentEntryId }, vaultId);
      patchLists(vaultId, (l) => ({ entries: l.entries.map((e) => (e.id === id ? entry : e)) }));
    } catch (err) {
      console.error("Failed to nest entry:", err);
    }
  },

  resolveCredential: async (id, vaultId) => {
    try {
      return await vaultInvoke<ResolvedCredential | null>("entry_resolve_credential", { id }, vaultId);
    } catch (err) {
      console.error("Failed to resolve credential:", err);
      return null;
    }
  },

  createFolder: async (name, parentId, icon, color) => {
    try {
      const vaultId = await entriesVaultId();
      const folder = await vaultInvoke<FolderData>("folder_create", { name, parent_id: parentId ?? null, icon: icon ?? null, color: color ?? null }, vaultId);
      patchLists(vaultId, (l) => ({ folders: [...l.folders, folder] }));
      return folder;
    } catch (err) {
      console.error("Failed to create folder:", err);
      toast.error("Couldn't create the folder");
      return null;
    }
  },

  updateFolder: async (id, updates, vaultIdArg) => {
    try {
      const vaultId = await targetVault(vaultIdArg);
      const folder = await vaultInvoke<FolderData>("folder_update", { id, ...updates }, vaultId);
      patchLists(vaultId, (l) => ({ folders: l.folders.map((f) => (f.id === id ? folder : f)) }));
      return folder;
    } catch (err) {
      console.error("Failed to update folder:", err);
      toast.error("Couldn't save the folder");
      return null;
    }
  },

  deleteFolder: async (id, vaultIdArg) => {
    try {
      const vaultId = await targetVault(vaultIdArg);
      await vaultInvoke("folder_delete", { id }, vaultId);
      const lists = listsOf(vaultId);
      set((state) => {
        // Collect all descendant folder IDs recursively
        const descendantFolderIds = new Set<string>();
        const collectDescendants = (parentId: string) => {
          descendantFolderIds.add(parentId);
          for (const f of lists.folders) {
            if (f.parent_id === parentId && !descendantFolderIds.has(f.id)) {
              collectDescendants(f.id);
            }
          }
        };
        collectDescendants(id);

        // Collect all entry IDs that lived (directly or transitively) inside any
        // of the deleted folders. Walks parent_entry_id chains so nested children
        // of entries-in-deleted-folders are also pruned.
        const removedEntryIds = new Set<string>();
        for (const entry of lists.entries) {
          if (entry.folder_id && descendantFolderIds.has(entry.folder_id)) {
            removedEntryIds.add(entry.id);
          }
        }
        let added = true;
        while (added) {
          added = false;
          for (const entry of lists.entries) {
            if (
              entry.parent_entry_id &&
              removedEntryIds.has(entry.parent_entry_id) &&
              !removedEntryIds.has(entry.id)
            ) {
              removedEntryIds.add(entry.id);
              added = true;
            }
          }
        }

        const nextIds = new Set(state.selectedEntryIds);
        for (const fid of descendantFolderIds) nextIds.delete(fid);
        for (const eid of removedEntryIds) nextIds.delete(eid);

        return {
          ...patchVaultEntries(state, vaultId, frontVaultId(), (l) => ({
            folders: l.folders.filter((f) => !descendantFolderIds.has(f.id)),
            entries: l.entries.filter((e) => !removedEntryIds.has(e.id)),
          })),
          selectedEntryIds: nextIds,
          selectedEntryId: deriveSingleId(nextIds),
        };
      });
    } catch (err) {
      console.error("Failed to delete folder:", err);
    }
  },

  moveFolder: async (id, parentId) => {
    try {
      const vaultId = await entriesVaultId();
      const folder = await vaultInvoke<FolderData>("folder_move", { id, parent_id: parentId }, vaultId);
      patchLists(vaultId, (l) => ({ folders: l.folders.map((f) => (f.id === id ? folder : f)) }));
    } catch (err) {
      console.error("Failed to move folder:", err);
    }
  },

  setSelectedEntry: (id, vaultId = null) => {
    const nextIds = id ? new Set([id]) : new Set<string>();
    set({ selectedEntryIds: nextIds, selectedEntryId: id, selectionVaultId: vaultId });
  },

  toggleSelectedEntry: (id, vaultId = null) => {
    set((state) => {
      // A selection holds items of one vault: an item of another vault starts a new one.
      const sameVault = state.selectedEntryIds.size === 0 || (state.selectionVaultId ?? frontVaultId()) === (vaultId ?? frontVaultId());
      const nextIds = new Set(sameVault ? state.selectedEntryIds : []);
      if (nextIds.has(id)) {
        nextIds.delete(id);
      } else {
        nextIds.add(id);
      }
      return { selectedEntryIds: nextIds, selectedEntryId: deriveSingleId(nextIds), selectionVaultId: vaultId };
    });
  },

  clearSelection: () => {
    set({ selectedEntryIds: new Set<string>(), selectedEntryId: null, selectionVaultId: null });
  },

  moveEntries: async (ids, target, vaultIdArg) => {
    let moved = 0, failed = 0;
    const vaultId = await targetVault(vaultIdArg);
    const payloadBase = target.parent_entry_id !== undefined && target.parent_entry_id !== null
      ? { parent_entry_id: target.parent_entry_id }
      : { folder_id: target.folder_id ?? null };
    for (const id of ids) {
      try {
        const entry = await vaultInvoke<EntryMeta>("entry_move", { id, ...payloadBase }, vaultId);
        patchLists(vaultId, (l) => ({ entries: l.entries.map((e) => (e.id === id ? entry : e)) }));
        moved++;
      } catch {
        failed++;
      }
    }
    return { moved, failed };
  },

  moveFolders: async (ids, parentId, vaultIdArg) => {
    let moved = 0, failed = 0;
    const vaultId = await targetVault(vaultIdArg);
    for (const id of ids) {
      try {
        const folder = await vaultInvoke<FolderData>("folder_move", { id, parent_id: parentId }, vaultId);
        patchLists(vaultId, (l) => ({ folders: l.folders.map((f) => (f.id === id ? folder : f)) }));
        moved++;
      } catch {
        failed++;
      }
    }
    return { moved, failed };
  },

  openEntry: async (id, vaultIdArg) => {
    const entry = (vaultIdArg === undefined ? get().entries : listsOf(vaultIdArg).entries).find((e) => e.id === id);
    if (!entry || entry.entry_type === "credential") return;

    // Tier enforcement: prevent opening locked entries
    if (isLockedIn(vaultIdArg, id)) {
      toastEntryLocked();
      return;
    }

    await connectInTab(entry, vaultIdArg);
  },

  openEntryWithCredential: async (id, credentialId, vaultIdArg) => {
    const entry = (vaultIdArg === undefined ? get().entries : listsOf(vaultIdArg).entries).find((e) => e.id === id);
    if (!entry || entry.entry_type === "credential") return;

    if (isLockedIn(vaultIdArg, id)) {
      toastEntryLocked();
      return;
    }

    await connectInTab(entry, vaultIdArg, undefined, credentialId);
  },

  reconnectSession: async (sessionId) => {
    const sessionStore = useSessionStore.getState();
    const session = sessionStore.sessions.find((s) => s.id === sessionId);
    if (!session?.entryId) return;
    if (session.metadata?.reconnecting) return; // guard against double-click
    // A first connect changes the tab's id as it finishes, which would leave this reconnect with no tab to finish on.
    if (isConnectInFlight(sessionId)) return;

    const entryId = session.entryId;
    const sessionType = session.type;
    // A session of no named vault reconnects from the vault in front, as before.
    const sessionVault = session.vaultId ?? undefined;

    // openEntry would refuse it only after the tab is marked connecting, and leave it that way.
    if (isLockedIn(sessionVault, entryId)) {
      toastEntryLocked();
      return;
    }

    // 1. Mark as reconnecting immediately (tab stays, shows spinner)
    sessionStore.updateSessionStatus(sessionId, "connecting");
    sessionStore.updateSessionMetadata(sessionId, { reconnecting: true });

    // 2. Disconnect backend WITHOUT removing session from store
    try {
      switch (sessionType) {
        case "rdp": await invoke("rdp_disconnect", { sessionId }); break;
        case "vnc": await invoke("vnc_disconnect", { sessionId }); break;
        case "ssh": case "local_shell":
          await invoke("terminal_close", { sessionId });
          disposeTerminalEntry(sessionId);
          break;
        case "web": await invoke("web_session_close", { sessionId }); break;
        case "command": await invoke("command_cancel", { sessionId }).catch(() => {}); break;
      }
    } catch { /* may already be disconnected */ }

    // 3. Wait for RDP server to release session slot
    if (sessionType === "rdp") {
      await new Promise((r) => setTimeout(r, 3000));
    }

    // 4. Bail if session was closed by user during the wait
    if (!useSessionStore.getState().sessions.find((s) => s.id === sessionId)) return;

    // 5. Connect again in the same tab: another tab of the entry may hold the entry id, or be reconnecting too.
    const { entries } = sessionVault === undefined ? get() : listsOf(sessionVault);
    const entry = entries.find((e) => e.id === entryId);
    if (!entry || entry.entry_type === "credential") {
      sessionStore.updateSessionStatus(sessionId, "disconnected", "This entry is no longer available.");
      sessionStore.updateSessionMetadata(sessionId, { reconnecting: false });
      return;
    }
    const tabId = await connectInTab(entry, sessionVault, sessionId);
    useSessionStore.getState().updateSessionMetadata(tabId, { reconnecting: false });
  },

  reconnectRdpSession: async (entryId) => {
    const session = useSessionStore.getState().sessions.find(
      (s) => s.entryId === entryId && s.type === "rdp"
    );
    if (session) await get().reconnectSession(session.id);
  },
}));

/** Changes one vault's lists: the top-level ones when it is the shown vault, else its own. */
function patchLists(vaultId: string | null, change: (lists: VaultEntries) => Partial<VaultEntries>): void {
  useEntryStore.setState((state) => patchVaultEntries(state, vaultId, frontVaultId(), change));
}
