import KnowledgeBadge, { useKnowledgeCounts } from "../knowledge/KnowledgeBadge";
import NewArticleDialog from "../knowledge/NewArticleDialog";
import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { useEntryStore, vaultEntriesOf } from "../../stores/entryStore";
import { lockedConnectionIds, useTierStore } from "../../stores/tierStore";
import { useShallow } from "zustand/react/shallow";
import { dragData, parseDragData, type DraggedItem } from "./treeDrag";
import { useVaultStore } from "../../stores/vaultStore";
import { useTeamStore } from "../../stores/teamStore";
import { useSyncStore } from "../../stores/syncStore";
import { activeStatus } from "../../stores/sync-reducers";
import { useAuthStore } from "../../stores/authStore";
import { invoke } from "../../lib/electron";
import { getEntryIcon, getEntryColor } from "./entryIcons";
import { gatewayDeleteMessage, gatewayUsageCount } from "./gatewayForm";
import { RD_GATEWAY_CREDENTIAL_TYPE } from "../../lib/rdpGateway";
import ConfirmDialog from "../common/ConfirmDialog";
import ConflictDot from "../sync/ConflictDot";
import { showContextMenu, type PopupMenuItem } from "../../utils/contextMenu";
import { isAsset, startChatAboutAsset } from "../../lib/startChatAboutAsset";
import { newEntrySubmenu, newFolderItem, newHereSubmenu, parseCreateAction, runCreateAction } from "./createMenu";
import { copyEntryPassword, copyEntrySecret, typeEntryLogin } from "../../lib/entryLogin";
import { toast } from "../common/Toast";
import { openDashboardForEntry, openFolderView } from "../../lib/openDashboard";
import UpgradeBanner from "../upgrade/UpgradeBanner";
import CredentialPicker from "../vault/CredentialPicker";
import type { EntryType, EntryMeta, FolderData } from "../../types/entry";
import { LockIcon, StarFilledIcon, UsersIcon } from "../../lib/icons";
import { TREE_INDENT_PX, TreeRow, cx } from "../ui";
import { treeKeyAction, visibleRows, type NavRow } from "./treeNav";
import MoveToDialog from "./MoveToDialog";
import { vaultInvoke } from "../../lib/vaultInvoke";

interface TreeNode {
  id: string;
  name: string;
  kind: "folder" | "entry";
  entryType?: EntryType;
  credentialType?: string | null;
  customIcon?: string | null;
  customColor?: string | null;
  children?: TreeNode[];
  sortOrder: number;
}

interface FolderGroup {
  path: string;
  entries: TreeNode[];
}

/** The open vault a tree shows, when the Vaults panel shows several. */
export interface TreeVault {
  /** The main process's id; every call the tree makes names it. */
  readonly id: string;
  readonly kind: "personal" | "team";
  /** Whether it is the vault in front, whose roles, conflicts and plan locks the stores hold. */
  readonly front: boolean;
  /** The key its open folders are kept under. */
  readonly expandKey: string | null;
  readonly name: string;
  /** Brings this vault to front before a step that opens a screen of the vault in front. */
  readonly activate: () => Promise<void>;
}

interface EntryTreeProps {
  searchQuery?: string;
  showFavoritesOnly?: boolean;
  /** Absent: the vault in front, as before several vaults showed at once. */
  vault?: TreeVault;
  /** Search results: tag each row with its vault's name and draw nothing when there is no hit. */
  tagRows?: boolean;
}

type MenuPoint = Pick<React.MouseEvent, "clientX" | "clientY" | "preventDefault" | "stopPropagation">;

const RESTORE_HINT = "You can bring them back from Recently deleted in Settings, Sync.";

const MOVE_ACROSS_VAULTS_MESSAGE = "Entries move only within their own vault.";

/** Row inset and indent per tree level (spec 3.6, 4.14). */
const ROW_INSET_PX = 4;
/** The first indent guide runs through the middle of a top-level row's 16px twistie. */
const GUIDE_OFFSET_PX = ROW_INSET_PX + 8;

/** One 1px line per ancestor level, shown while the tree is hovered or focused. */
function IndentGuides({ depth }: { depth: number }) {
  if (depth === 0) return null;
  return (
    <>
      {Array.from({ length: depth }, (_, k) => (
        <span
          key={k}
          data-indent-guide=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 w-px bg-(--c-indent-guide) opacity-0 transition-opacity duration-100 group-hover/tree:opacity-100 group-focus-within/tree:opacity-100"
          style={{ left: `${GUIDE_OFFSET_PX + k * TREE_INDENT_PX}px` }}
        />
      ))}
    </>
  );
}

function rowElement(root: HTMLElement | null, id: string): HTMLElement | null {
  return Array.from(root?.querySelectorAll<HTMLElement>("[data-node-id]") ?? []).find((el) => el.dataset.nodeId === id) ?? null;
}

function saveExpandedFolders(folders: Set<string>, favoritesMode: boolean, vid: string | null): void {
  if (!vid) return;
  const base = favoritesMode ? "expanded-folders-favorites" : "expanded-folders";
  invoke("ui_state_set", { key: `${base}::${vid}`, value: [...folders] }).catch(() => {});
}

/**
 * Check whether dropping `movingId` onto `targetId` would create a cycle.
 * Walks the target's parent chain (parent_entry_id for entries, parent_id for
 * folders) looking for movingId.
 */
function wouldCreateCycle(
  movingId: string,
  targetId: string,
  targetKind: "folder" | "entry",
  entries: EntryMeta[],
  folders: FolderData[],
): boolean {
  if (movingId === targetId) return true;
  const visited = new Set<string>();

  if (targetKind === "entry") {
    const entryMap = new Map(entries.map((e) => [e.id, e]));
    let current: EntryMeta | undefined = entryMap.get(targetId);
    while (current) {
      if (visited.has(current.id)) return true;
      visited.add(current.id);
      if (current.parent_entry_id === movingId) return true;
      current = current.parent_entry_id ? entryMap.get(current.parent_entry_id) : undefined;
    }
    return false;
  }

  const folderMap = new Map(folders.map((f) => [f.id, f]));
  let current = folderMap.get(targetId);
  while (current) {
    if (visited.has(current.id)) return true;
    visited.add(current.id);
    if (current.parent_id === movingId) return true;
    current = current.parent_id ? folderMap.get(current.parent_id) : undefined;
  }
  return false;
}

export default function EntryTree({ searchQuery, showFavoritesOnly, vault, tagRows }: EntryTreeProps) {
  const store = useEntryStore();
  const {
    selectedEntryIds,
    clearSelection,
  } = store;
  const frontId = useVaultStore((s) => s.activeVaultId);
  const { entries, folders, hiddenEntries } = useEntryStore(
    useShallow((s) => vaultEntriesOf(s, vault?.id ?? null, frontId)),
  );
  // Every call names this tree's vault; a tree of no vault names the one in front, as before.
  const callVault = vault?.id;
  const ownSelection = (store.selectionVaultId ?? frontId) === (vault?.id ?? frontId);
  const isSelectedHere = useCallback((id: string) => ownSelection && selectedEntryIds.has(id), [ownSelection, selectedEntryIds]);
  const setSelectedEntry = useCallback((id: string | null) => store.setSelectedEntry(id, vault?.id ?? null), [store, vault?.id]);
  const toggleSelectedEntry = useCallback((id: string) => store.toggleSelectedEntry(id, vault?.id ?? null), [store, vault?.id]);
  const openEntry = useCallback((id: string) => store.openEntry(id, callVault), [store, callVault]);
  const openEntryWithCredential = useCallback((id: string, cred: string) => store.openEntryWithCredential(id, cred, callVault), [store, callVault]);
  const deleteEntry = useCallback((id: string) => store.deleteEntry(id, callVault), [store, callVault]);
  const deleteFolder = useCallback((id: string) => store.deleteFolder(id, callVault), [store, callVault]);
  const moveEntries = useCallback((ids: string[], target: { folder_id?: string | null; parent_entry_id?: string | null }) => store.moveEntries(ids, target, callVault), [store, callVault]);
  const moveFolders = useCallback((ids: string[], parentId: string | null) => store.moveFolders(ids, parentId, callVault), [store, callVault]);
  const updateEntry = useCallback((id: string, updates: Partial<EntryMeta>) => store.updateEntry(id, updates, callVault), [store, callVault]);
  const updateFolder = useCallback((id: string, updates: { name?: string }) => store.updateFolder(id, updates, callVault), [store, callVault]);
  const resolveCredential = useCallback((id: string) => store.resolveCredential(id, callVault), [store, callVault]);
  const duplicateEntry = useCallback((id: string) => store.duplicateEntry(id, callVault), [store, callVault]);
  const getEntry = useCallback((id: string) => store.getEntry(id, callVault), [store, callVault]);
  /** Screens and dialogs outside the tree show the vault in front, so this vault comes to front first. */
  const toFront = useCallback(async () => {
    if (vault && !vault.front) await vault.activate();
  }, [vault]);
  const knowledgeCounts = useKnowledgeCounts(hiddenEntries);
  const [newArticleFor, setNewArticleFor] = useState<{ entryId: string } | { folderId: string } | null>(null);

  const frontLockedIds = useTierStore((s) => s.lockedEntryIds);
  const maxConnections = useTierStore((s) => s.maxConnections);
  const isFront = vault?.front ?? true;
  const lockedEntryIds = useMemo(
    () => (isFront ? frontLockedIds : lockedConnectionIds(entries, maxConnections)),
    [isFront, frontLockedIds, entries, maxConnections],
  );
  const isEntryLocked = useCallback((id: string) => lockedEntryIds.has(id), [lockedEntryIds]);
  const authMode = useAuthStore((s) => s.authMode);
  const frontType = useVaultStore((s) => s.vaultType);
  const currentVaultPath = useVaultStore((s) => s.currentVaultPath);
  const teamVaultId = useVaultStore((s) => s.teamVaultId);
  const vaultType = vault?.kind ?? frontType;

  const frontKey = frontType === "team" && teamVaultId
    ? `team::${teamVaultId}`
    : currentVaultPath
      ? `personal::${currentVaultPath}`
      : null;
  const vaultId = vault ? vault.expandKey : frontKey;

  // Only the vault in front has a sync engine, and its deletions wait in Recently deleted.
  const canRestoreDeleted = useSyncStore((s) => activeStatus(s.state) !== null) && vaultType === "personal" && isFront;
  const getEffectiveRole = useTeamStore((s) => s.getEffectiveRole);
  const canManagePerms = useTeamStore((s) => s.canManagePermissions);

  const [expandedAll, setExpandedAll] = useState<Set<string>>(new Set());
  const [expandedFav, setExpandedFav] = useState<Set<string>>(new Set());
  const [deleteConfirm, setDeleteConfirm] = useState<{ node: TreeNode } | null>(null);
  const [multiDeleteConfirm, setMultiDeleteConfirm] = useState<{ count: number; ids: Array<{ id: string; kind: "folder" | "entry" }> } | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [dragOverRoot, setDragOverRoot] = useState(false);
  const [credPickerEntryId, setCredPickerEntryId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [moving, setMoving] = useState<TreeNode | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const renamedRef = useRef<string | null>(null);

  const connectionCount = useMemo(() => entries.filter((e) => e.entry_type !== 'credential' && e.entry_type !== 'document').length, [entries]);

  // Whether we're in a flat display mode (no folder structure shown)
  const isFlatMode = !!(searchQuery || showFavoritesOnly);

  // Select the active expanded set based on view mode
  const expandedFolders = showFavoritesOnly ? expandedFav : expandedAll;
  const setExpandedFolders = showFavoritesOnly ? setExpandedFav : setExpandedAll;

  // Load persisted expanded folders when vault changes
  useEffect(() => {
    if (!vaultId) {
      setExpandedAll(new Set());
      setExpandedFav(new Set());
      return;
    }
    invoke<string[] | null>("ui_state_get", { key: `expanded-folders::${vaultId}` })
      .then((arr) => setExpandedAll(arr?.length ? new Set(arr) : new Set()))
      .catch(() => setExpandedAll(new Set()));
    invoke<string[] | null>("ui_state_get", { key: `expanded-folders-favorites::${vaultId}` })
      .then((arr) => setExpandedFav(arr?.length ? new Set(arr) : new Set()))
      .catch(() => setExpandedFav(new Set()));
  }, [vaultId]);

  useEffect(() => {
    if (renamingId && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
    // The input is gone when a rename ends: keyboard focus goes back to the row that was renamed.
    if (renamingId) renamedRef.current = renamingId;
    else if (renamedRef.current) {
      const row = rowElement(treeRef.current, renamedRef.current);
      if (row && (document.activeElement === document.body || !document.activeElement)) row.focus();
      renamedRef.current = null;
    }
  }, [renamingId]);

  // Listen for delete-selected event (from Delete/Backspace key)
  useEffect(() => {
    const handleDeleteSelected = () => {
      const state = useEntryStore.getState();
      const front = useVaultStore.getState().activeVaultId;
      // Only the tree of the vault the selection is in answers the Delete key.
      if ((state.selectionVaultId ?? front) !== (vault?.id ?? front)) return;
      const lists = vaultEntriesOf(state, vault?.id ?? null, front);
      const selIds = state.selectedEntryIds;
      if (selIds.size === 0) return;

      if (selIds.size > 1) {
        // Multi-delete
        const items: Array<{ id: string; kind: "folder" | "entry" }> = [];
        for (const id of selIds) {
          const folder = lists.folders.find((f) => f.id === id);
          if (folder) {
            items.push({ id, kind: "folder" });
            continue;
          }
          const entry = lists.entries.find((e) => e.id === id);
          if (entry) {
            items.push({ id, kind: "entry" });
          }
        }
        if (items.length > 0) {
          setMultiDeleteConfirm({ count: items.length, ids: items });
        }
        return;
      }

      // Single delete (existing behavior)
      const currentId = state.selectedEntryId;
      if (!currentId) return;

      const folder = lists.folders.find((f) => f.id === currentId);
      if (folder) {
        setDeleteConfirm({
          node: { id: folder.id, name: folder.name, kind: "folder", sortOrder: folder.sort_order },
        });
        return;
      }
      const entry = lists.entries.find((e) => e.id === currentId);
      if (entry) {
        setDeleteConfirm({
          node: {
            id: entry.id, name: entry.name, kind: "entry", entryType: entry.entry_type,
            credentialType: entry.credential_type, sortOrder: entry.sort_order,
          },
        });
      }
    };

    document.addEventListener("conduit:delete-selected", handleDeleteSelected);
    return () => document.removeEventListener("conduit:delete-selected", handleDeleteSelected);
  }, [vault?.id]);

  // Prune stale folder IDs when folders change (both sets)
  useEffect(() => {
    if (!vaultId) return;
    const folderIds = new Set(folders.map((f) => f.id));
    if (folderIds.size === 0) return;
    const pruneSet = (setter: typeof setExpandedAll, favMode: boolean) => {
      setter((prev) => {
        let changed = false;
        const next = new Set<string>();
        for (const id of prev) {
          if (folderIds.has(id)) {
            next.add(id);
          } else {
            changed = true;
          }
        }
        if (changed) {
          saveExpandedFolders(next, favMode, vaultId);
          return next;
        }
        return prev;
      });
    };
    pruneSet(setExpandedAll, false);
    pruneSet(setExpandedFav, true);
  }, [folders, vaultId]);

  const toggleFolder = useCallback((id: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      saveExpandedFolders(next, !!showFavoritesOnly, vaultId);
      return next;
    });
  }, [setExpandedFolders, showFavoritesOnly, vaultId]);

  const startRename = useCallback((node: TreeNode) => {
    setRenamingId(node.id);
    setRenameValue(node.name);
  }, []);

  const commitRename = useCallback((node: TreeNode) => {
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== node.name) {
      if (node.kind === "folder") {
        updateFolder(node.id, { name: trimmed });
      } else {
        updateEntry(node.id, { name: trimmed });
      }
    }
    setRenamingId(null);
  }, [renameValue, updateFolder, updateEntry]);

  const handleDelete = useCallback((node: TreeNode) => {
    setDeleteConfirm({ node });
  }, []);

  const confirmDelete = useCallback(async () => {
    if (!deleteConfirm) return;
    const { node } = deleteConfirm;
    if (node.kind === "folder") {
      await deleteFolder(node.id);
    } else {
      await deleteEntry(node.id);
    }
    setDeleteConfirm(null);
  }, [deleteConfirm, deleteFolder, deleteEntry]);

  const confirmMultiDelete = useCallback(async () => {
    if (!multiDeleteConfirm) return;
    for (const item of multiDeleteConfirm.ids) {
      if (item.kind === "folder") {
        await deleteFolder(item.id);
      } else {
        await deleteEntry(item.id);
      }
    }
    clearSelection();
    setMultiDeleteConfirm(null);
  }, [multiDeleteConfirm, deleteFolder, deleteEntry, clearSelection]);

  const handleDoubleClick = useCallback((node: TreeNode) => {
    if (node.kind === "entry" && node.entryType !== "credential") {
      if (isEntryLocked(node.id)) {
        toast.error("This entry is locked. Upgrade your plan to access it.");
        return;
      }
      // Double-click opens just this entry; clear multi-selection
      setSelectedEntry(node.id);
      openEntry(node.id);
    }
  }, [openEntry, isEntryLocked, setSelectedEntry]);

  const handleEdit = useCallback(async (nodeId: string) => {
    await toFront();
    document.dispatchEvent(new CustomEvent("conduit:edit-entry", { detail: nodeId }));
  }, [toFront]);

  const handleCopyHost = useCallback(async (nodeId: string) => {
    const entry = entries.find((e) => e.id === nodeId);
    if (entry?.host) {
      await navigator.clipboard.writeText(entry.host);
      toast.success("Host copied");
    }
  }, [entries]);

  const handleCopyUsername = useCallback(async (nodeId: string) => {
    const cred = await resolveCredential(nodeId);
    if (cred?.username) {
      await navigator.clipboard.writeText(cred.username);
      toast.success("Username copied");
    } else {
      toast.error("No username available");
    }
  }, [resolveCredential]);

  const handleCopyPassword = useCallback((nodeId: string) => copyEntryPassword(nodeId, callVault), [callVault]);

  const handleToggleFavorite = useCallback((nodeId: string) => {
    const entry = entries.find((e) => e.id === nodeId);
    if (entry) {
      updateEntry(nodeId, { is_favorite: !entry.is_favorite });
    }
  }, [entries, updateEntry]);

  /**
   * Handle drop of items onto a target node.
   * - targetId === null  → drop on the root zone
   * - target is a folder → set folder_id on dropped entries; reparent dropped folders
   * - target is an entry → set parent_entry_id on dropped entries; folders cannot
   *   be nested under entries (those drops are skipped)
   */
  const moveItems = useCallback(async (items: readonly DraggedItem[], targetId: string | null) => {
    // Team roles are known for the vault in front only.
    await toFront();

    const targetIsEntry = targetId ? entries.some((en) => en.id === targetId) : false;
    const targetIsFolder = targetId ? folders.some((f) => f.id === targetId) : false;
    const targetKind: "folder" | "entry" | "root" = targetId === null
      ? "root"
      : targetIsEntry
        ? "entry"
        : targetIsFolder
          ? "folder"
          : "root";

    const entryIdsToMove: string[] = [];
    const folderIdsToMove: string[] = [];
    let skipped = 0;
    let folderOnEntryRejected = 0;

    for (const item of items) {
      // Skip self-drop
      if (item.id === targetId) { skipped++; continue; }

      // Folders cannot be nested under entries.
      if (item.kind === "folder" && targetKind === "entry") {
        folderOnEntryRejected++;
        continue;
      }

      // Cycle detection: folder→folder uses folder chain, entry→entry uses entry chain.
      if (targetId && targetKind !== "root") {
        if (item.kind === "folder" && targetKind === "folder") {
          if (wouldCreateCycle(item.id, targetId, "folder", entries, folders)) {
            skipped++;
            continue;
          }
        } else if (item.kind === "entry" && targetKind === "entry") {
          if (wouldCreateCycle(item.id, targetId, "entry", entries, folders)) {
            skipped++;
            continue;
          }
        }
      }

      // Skip permission-denied items in team vaults
      if (vaultType === "team") {
        const entry = entries.find((en) => en.id === item.id);
        const folder = folders.find((f) => f.id === item.id);
        const parentFolderId = item.kind === "entry" ? entry?.folder_id : folder?.parent_id;
        const role = getEffectiveRole(parentFolderId ?? undefined) ?? "viewer";
        if (role !== "admin" && role !== "editor") {
          skipped++;
          continue;
        }
      }

      if (item.kind === "folder") {
        folderIdsToMove.push(item.id);
      } else {
        entryIdsToMove.push(item.id);
      }
    }

    if (skipped > 0) {
      toast.info(`${skipped} item${skipped > 1 ? "s" : ""} skipped (circular reference or insufficient permissions)`);
    }
    if (folderOnEntryRejected > 0) {
      toast.info(`${folderOnEntryRejected} folder${folderOnEntryRejected > 1 ? "s" : ""} skipped. Folders cannot be nested under entries.`);
    }

    // Resolve the target for entries and folders separately.
    // Entries: either set folder_id (folder/root target) or parent_entry_id (entry target).
    // Folders: only ever set parent_id (folder/root target — entries already filtered out).
    const entryTarget: { folder_id?: string | null; parent_entry_id?: string | null } =
      targetKind === "entry"
        ? { parent_entry_id: targetId! }
        : { folder_id: targetId };

    const folderTargetId = targetKind === "entry" ? null : targetId;

    const results = await Promise.all([
      entryIdsToMove.length > 0 ? moveEntries(entryIdsToMove, entryTarget) : { moved: 0, failed: 0 },
      folderIdsToMove.length > 0 ? moveFolders(folderIdsToMove, folderTargetId) : { moved: 0, failed: 0 },
    ]);

    const totalFailed = results[0].failed + results[1].failed;
    if (totalFailed > 0) {
      toast.error(`Failed to move ${totalFailed} item${totalFailed > 1 ? "s" : ""}`);
    }

    // Auto-expand the target after a successful move so the user sees the
    // moved items immediately. Works for folders AND entries-with-children.
    if (targetId && (results[0].moved > 0 || results[1].moved > 0)) {
      setExpandedFolders((prev) => {
        if (prev.has(targetId)) return prev;
        const next = new Set(prev);
        next.add(targetId);
        saveExpandedFolders(next, !!showFavoritesOnly, vaultId);
        return next;
      });
    }
  }, [folders, entries, toFront, vaultType, getEffectiveRole, moveEntries, moveFolders, setExpandedFolders, showFavoritesOnly, vaultId]);

  const handleDrop = useCallback(async (e: React.DragEvent, targetId: string | null) => {
    e.preventDefault();
    setDragOverFolderId(null);
    setDragOverRoot(false);

    const data = e.dataTransfer.getData("application/conduit-node");
    if (!data) return;

    const dragged = parseDragData(data);
    if (dragged === null) return;
    if (dragged.vaultId !== (vault?.id ?? null)) {
      toast.info(MOVE_ACROSS_VAULTS_MESSAGE);
      return;
    }
    await moveItems(dragged.items, targetId);
  }, [vault?.id, moveItems]);

  const handleContextMenu = useCallback(async (e: MenuPoint, node: TreeNode) => {
    e.preventDefault();
    e.stopPropagation();

    // Multi-select context menu: if right-clicking an item in the selection with multiple items
    if (isSelectedHere(node.id) && selectedEntryIds.size > 1) {
      const count = selectedEntryIds.size;
      const items: PopupMenuItem[] = [
        { id: "header", label: `${count} items selected`, type: "separator" },
        { id: "delete_multi", label: `Delete ${count} Items`, variant: "danger", icon: "trash" },
      ];
      const selected = await showContextMenu(e.clientX, e.clientY, items);
      if (selected === "delete_multi") {
        const deleteItems: Array<{ id: string; kind: "folder" | "entry" }> = [];
        for (const id of selectedEntryIds) {
          if (folders.find((f) => f.id === id)) {
            deleteItems.push({ id, kind: "folder" });
          } else if (entries.find((en) => en.id === id)) {
            deleteItems.push({ id, kind: "entry" });
          }
        }
        setMultiDeleteConfirm({ count: deleteItems.length, ids: deleteItems });
      }
      return;
    }

    // Roles, dialogs and the info screens follow the vault in front.
    await toFront();

    // Not in multi-selection: clear selection and select this item
    if (!isSelectedHere(node.id)) {
      setSelectedEntry(node.id);
    }

    const items: PopupMenuItem[] = [];

    if (node.kind === "folder") {
      // For team vaults, use effective role; fall back to "viewer" if null (permissions still loading)
      const role = vaultType === "team" ? (getEffectiveRole(node.id) ?? "viewer") : "admin";
      const canEdit = role === "admin" || role === "editor";

      items.push({ id: "view_info", label: "View Info", icon: "infoCircle" });
      if (canEdit) {
        items.push({ id: "sep_info", label: "", type: "separator" });
        items.push(newEntrySubmenu());
        items.push(newFolderItem());
        items.push({ id: "new_article", label: "Add Knowledge Article", icon: "notes" });
        items.push({ id: "sep1", label: "", type: "separator" });
        items.push({ id: "edit_folder", label: "Edit Folder", icon: "pencil" });
        items.push({ id: "rename", label: "Rename", icon: "textCursor" });
        items.push({ id: "move_to", label: "Move to...", icon: "folderOpen" });
      }
      if (vaultType === "team" && canManagePerms()) {
        items.push({ id: "sep_perms", label: "", type: "separator" });
        items.push({ id: "manage_permissions", label: "Manage Permissions", icon: "shield" });
      }
      if (role === "admin") {
        items.push({ id: "sep2", label: "", type: "separator" });
        items.push({ id: "delete", label: "Delete", variant: "danger", icon: "trash" });
      }
    } else {
      const entry = entries.find((en) => en.id === node.id);
      const parentFolderId = entry?.folder_id;
      // For team vaults, use effective role; fall back to "viewer" if null (permissions still loading)
      const role = vaultType === "team" ? (getEffectiveRole(parentFolderId ?? undefined) ?? "viewer") : "admin";
      const canEdit = role === "admin" || role === "editor";
      const isConnection = node.entryType !== "credential";
      const isCredential = node.entryType === "credential";
      const locked = isEntryLocked(node.id);

      // For credential entries, ask whether a one-time password is saved (never the seed)
      let hasTotp = false;
      if (isCredential && !locked) {
        try {
          hasTotp = (await getEntry(node.id)).has_totp;
        } catch { /* ignore — just won't show OTP option */ }
      }

      if (locked) {
        // Locked entries: only upgrade prompt + delete (to free up slots)
        items.push({ id: "upgrade", label: "Upgrade to Access", icon: "lock" });
        items.push({ id: "sep1", label: "", type: "separator" });
        if (role === "admin") {
          items.push({ id: "delete", label: "Delete", variant: "danger", icon: "trash" });
        }
      } else {
        if (isConnection) {
          items.push({ id: "open", label: "Open Session", icon: "playerPlay" });
          const openWithChildren: PopupMenuItem[] = [
            { id: "open_external", label: "Open External", icon: "externalLink" },
          ];
          if (node.entryType !== "web") {
            openWithChildren.push({
              id: "open_with_credential", label: "Open with Credential\u2026", icon: "key",
            });
          }
          items.push({ id: "open_with", label: "Open With", icon: "ellipsis", children: openWithChildren });
          if (vault && isAsset(node.entryType)) items.push({ id: "start_chat", label: "Start a Chat About This Entry", icon: "messageChatbot" });
        }
        items.push({ id: "view_info", label: "View Info", icon: "infoCircle" });
        items.push({ id: "sep0", label: "", type: "separator" });
        if (canEdit) {
          items.push({ id: "edit", label: "Edit", icon: "pencil" });
        }
        if (isConnection && entry?.host) {
          items.push({ id: "copy_host", label: "Copy Host", icon: "server" });
        }
        if (entry?.username || entry?.credential_id) {
          items.push({ id: "copy_username", label: "Copy Username", icon: "user" });
        }
        items.push({ id: "copy_password", label: "Copy Password", icon: "key" });
        if (hasTotp) {
          items.push({ id: "copy_otp", label: "Copy OTP", icon: "clock" });
        }
        const autoTypeChildren: PopupMenuItem[] = [
          { id: "autotype_username", label: "Type Username", icon: "user" },
          { id: "autotype_password", label: "Type Password", icon: "key" },
          { id: "autotype_username_tab_password", label: "Type Both (Tab Between)", icon: "keyboard" },
        ];
        items.push({ id: "autotype", label: "Auto-type", icon: "keyboard", children: autoTypeChildren });
        items.push({ id: "sep1", label: "", type: "separator" });
        items.push({ id: "favorite", label: entry?.is_favorite ? "Unfavorite" : "Favorite", icon: entry?.is_favorite ? "starFilled" : "star" });
        if (canEdit) {
          items.push({ id: "rename", label: "Rename", icon: "textCursor" });
          items.push({ id: "move_to", label: "Move to...", icon: "folderOpen" });
          items.push({ id: "duplicate", label: "Duplicate", icon: "copy" });
          items.push({ id: "new_article", label: "Add Knowledge Article", icon: "notes" });
          items.push({ id: "sep_new", label: "", type: "separator" });
          items.push(newHereSubmenu(parentFolderId ? "New in This Folder" : "New at Top Level"));
        }
        if (role === "admin") {
          items.push({ id: "sep2", label: "", type: "separator" });
          items.push({ id: "delete", label: "Delete", variant: "danger", icon: "trash" });
        }
      }
    }

    const selected = await showContextMenu(e.clientX, e.clientY, items);
    if (!selected) return;

    const createAction = parseCreateAction(selected);
    if (createAction) {
      const target = node.kind === "folder" ? node.id : (entries.find((en) => en.id === node.id)?.folder_id ?? null);
      runCreateAction(createAction, target);
      return;
    }

    switch (selected) {
      case "upgrade":
        invoke('auth_open_pricing');
        break;
      case "new_article":
        setNewArticleFor(node.kind === "folder" ? { folderId: node.id } : { entryId: node.id });
        break;
      case "edit_folder":
        document.dispatchEvent(new CustomEvent("conduit:edit-folder", { detail: node.id }));
        break;
      case "open":
        openEntry(node.id);
        break;
      case "start_chat":
        if (vault) void startChatAboutAsset({ asset: { id: node.id, name: node.name, type: node.entryType ?? "" }, vault: { id: vault.id, name: vault.name } });
        break;
      case "view_info":
        if (node.kind === "folder") openFolderView(node.id);
        else openDashboardForEntry(node.id);
        break;
      case "open_external":
        vaultInvoke("entry_open_external", { id: node.id }, callVault).catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          toast.error(`Failed to open external: ${msg}`);
        });
        break;
      case "open_with_credential":
        setCredPickerEntryId(node.id);
        break;
      case "edit":
        handleEdit(node.id);
        break;
      case "copy_host":
        handleCopyHost(node.id);
        break;
      case "copy_username":
        handleCopyUsername(node.id);
        break;
      case "copy_password":
        handleCopyPassword(node.id);
        break;
      case "copy_otp":
        await copyEntrySecret(node.id, "totp", callVault);
        break;
      case "autotype_username":
        await typeEntryLogin(node.id, "username", callVault);
        break;
      case "autotype_password":
        await typeEntryLogin(node.id, "password", callVault);
        break;
      case "autotype_username_tab_password":
        await typeEntryLogin(node.id, "username_tab_password", callVault);
        break;
      case "favorite":
        handleToggleFavorite(node.id);
        break;
      case "rename":
        startRename(node);
        break;
      case "move_to":
        setMoving(node);
        break;
      case "duplicate":
        duplicateEntry(node.id);
        break;
      case "manage_permissions":
        document.dispatchEvent(new CustomEvent("conduit:folder-permissions", {
          detail: { folderId: node.id, folderName: node.name },
        }));
        break;
      case "delete":
        handleDelete(node);
        break;
    }
  }, [entries, isSelectedHere, toFront, callVault, selectedEntryIds, setSelectedEntry, openEntry, openEntryWithCredential, startRename, handleDelete, handleEdit, handleCopyHost, handleCopyUsername, handleCopyPassword, handleToggleFavorite, duplicateEntry, isEntryLocked, vaultType, getEffectiveRole, canManagePerms, getEntry]);

  // Set of favorite entry IDs for quick lookup
  const favoriteIds = useMemo(
    () => new Set(entries.filter((e) => e.is_favorite).map((e) => e.id)),
    [entries]
  );

  // Build the tree from flat entries and folders
  const tree = useMemo(() => {
    const query = searchQuery?.toLowerCase() ?? "";

    // Filter entries by search
    let filteredEntries = query
      ? entries.filter(
          (e) =>
            e.name.toLowerCase().includes(query) ||
            (e.host && e.host.toLowerCase().includes(query)) ||
            (e.username && e.username.toLowerCase().includes(query))
        )
      : entries;

    // Apply favorites filter
    if (showFavoritesOnly) {
      filteredEntries = filteredEntries.filter((e) => e.is_favorite);
    }

    // If searching or showing favorites, group results by folder path
    if (query || showFavoritesOnly) {
      const folderLookup = new Map(folders.map((f) => [f.id, f]));
      const pathCache = new Map<string, string>();

      const getFolderPath = (folderId: string | null): string => {
        if (folderId === null) return "/";
        if (pathCache.has(folderId)) return pathCache.get(folderId)!;
        const segments: string[] = [];
        let current = folderLookup.get(folderId);
        while (current) {
          segments.unshift(current.name);
          current = current.parent_id ? folderLookup.get(current.parent_id) : undefined;
        }
        const path = segments.length > 0 ? segments.join(" / ") : "/";
        pathCache.set(folderId, path);
        return path;
      };

      const groups = new Map<string, FolderGroup>();
      for (const e of filteredEntries) {
        const path = getFolderPath(e.folder_id);
        if (!groups.has(path)) {
          groups.set(path, { path, entries: [] });
        }
        groups.get(path)!.entries.push({
          id: e.id,
          name: e.name,
          kind: "entry",
          entryType: e.entry_type,
          credentialType: e.credential_type,
          customIcon: e.icon,
          customColor: e.color,
          sortOrder: e.sort_order,
        });
      }

      for (const group of groups.values()) {
        group.entries.sort((a, b) => a.name.localeCompare(b.name));
      }

      return [...groups.values()].sort((a, b) => {
        if (a.path === "/") return -1;
        if (b.path === "/") return 1;
        return a.path.localeCompare(b.path);
      });
    }

    // Build hierarchical tree
    const folderMap = new Map<string, TreeNode>();
    const entryMap = new Map<string, TreeNode>();
    const rootNodes: TreeNode[] = [];

    // Create folder nodes (children populated below)
    for (const folder of folders) {
      folderMap.set(folder.id, {
        id: folder.id,
        name: folder.name,
        kind: "folder",
        customIcon: folder.icon,
        customColor: folder.color,
        children: [],
        sortOrder: folder.sort_order,
      });
    }

    // Create entry nodes — entries can also act as containers
    for (const entry of filteredEntries) {
      entryMap.set(entry.id, {
        id: entry.id,
        name: entry.name,
        kind: "entry",
        entryType: entry.entry_type,
        credentialType: entry.credential_type,
        customIcon: entry.icon,
        customColor: entry.color,
        children: [],
        sortOrder: entry.sort_order,
      });
    }

    // Attach each entry to its container: parent_entry_id wins over folder_id,
    // and an entry whose parent isn't visible (e.g. filtered out by search)
    // falls back to its folder, then to root.
    for (const entry of filteredEntries) {
      const node = entryMap.get(entry.id)!;
      if (entry.parent_entry_id && entryMap.has(entry.parent_entry_id)) {
        entryMap.get(entry.parent_entry_id)!.children!.push(node);
      } else if (entry.folder_id && folderMap.has(entry.folder_id)) {
        folderMap.get(entry.folder_id)!.children!.push(node);
      } else {
        rootNodes.push(node);
      }
    }

    // Build folder hierarchy
    for (const folder of folders) {
      const node = folderMap.get(folder.id)!;
      if (folder.parent_id && folderMap.has(folder.parent_id)) {
        folderMap.get(folder.parent_id)!.children!.push(node);
      } else {
        rootNodes.push(node);
      }
    }

    // Sort children by sort_order then name
    const sortChildren = (nodes: TreeNode[]) => {
      nodes.sort((a, b) => {
        // Folders first
        if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return a.name.localeCompare(b.name);
      });
      for (const node of nodes) {
        if (node.children) sortChildren(node.children);
      }
    };
    sortChildren(rootNodes);

    return rootNodes;
  }, [entries, folders, searchQuery, showFavoritesOnly]);

  const navRows: NavRow[] = isFlatMode
    ? (tree as FolderGroup[]).flatMap((group) => group.entries.map((node) => ({ id: node.id, parentId: null, expandable: false, expanded: false })))
    : visibleRows(tree as TreeNode[], expandedFolders, isExpandableNode);
  const tabStopId = navRows.some((row) => row.id === focusedId) ? focusedId : (navRows[0]?.id ?? null);

  const findNode = (id: string): TreeNode | undefined => {
    const groups = isFlatMode ? (tree as FolderGroup[]).map((g) => g.entries) : [tree as TreeNode[]];
    const search = (nodes: TreeNode[]): TreeNode | undefined => {
      for (const node of nodes) {
        if (node.id === id) return node;
        const inside = node.children && search(node.children);
        if (inside) return inside;
      }
      return undefined;
    };
    for (const nodes of groups) {
      const found = search(nodes);
      if (found) return found;
    }
    return undefined;
  };

  const canEditNode = (node: TreeNode): boolean => {
    if (node.kind === "entry" && isEntryLocked(node.id)) return false;
    if (vaultType !== "team") return true;
    const folderId = node.kind === "folder" ? node.id : (entries.find((en) => en.id === node.id)?.folder_id ?? undefined);
    const role = getEffectiveRole(folderId) ?? "viewer";
    return role === "admin" || role === "editor";
  };

  const focusRow = (id: string) => {
    setFocusedId(id);
    setSelectedEntry(id);
    rowElement(treeRef.current, id)?.focus();
  };

  const handleTreeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.tagName === "INPUT") return;
    const rowEl = target.closest<HTMLElement>("[data-node-id]");
    const id = rowEl?.dataset.nodeId;
    if (!rowEl || !id) return;
    const action = treeKeyAction(e, navRows, id);
    if (!action) return;
    e.preventDefault();
    const node = findNode(id);
    switch (action.type) {
      case "focus":
        focusRow(action.id);
        break;
      case "expand":
      case "collapse":
        toggleFolder(id);
        break;
      case "activate":
        if (!node) break;
        setSelectedEntry(id);
        if (node.kind === "folder") toggleFolder(id);
        else if (node.entryType !== "credential") handleDoubleClick(node);
        else openDashboardForEntry(id);
        break;
      case "menu": {
        if (!node) break;
        const rect = rowEl.getBoundingClientRect();
        void handleContextMenu({ clientX: rect.left + 24, clientY: rect.bottom, preventDefault: () => undefined, stopPropagation: () => undefined }, node);
        break;
      }
      case "rename":
        if (node && canEditNode(node)) startRename(node);
        break;
    }
  };

  const renderGroup = (group: FolderGroup) => {
    if (group.entries.length === 0) return null;
    return (
      <div key={group.path} role="group" aria-label={group.path === "/" ? "Root" : group.path} className="mt-2 first:mt-0">
        <div
          aria-hidden="true"
          className="flex h-row items-center px-2 text-meta font-semibold text-ink-muted"
          title={group.path === "/" ? "Root" : group.path}
        >
          <span className="truncate">{group.path === "/" ? "Root" : group.path}</span>
        </div>
        {group.entries.map((node) => renderNode(node, 0))}
      </div>
    );
  };

  function isExpandableNode(node: TreeNode): boolean {
    return node.kind === "folder" || (node.children?.length ?? 0) > 0;
  }

  const renderNode = (node: TreeNode, depth: number = 0) => {
    const isFolder = node.kind === "folder";
    // Folders are always expandable (so empty folders still show a chevron);
    // entries are expandable only when they actually contain nested children.
    const isExpandable = isExpandableNode(node);
    const isExpanded = expandedFolders.has(node.id);
    const isSelected = isSelectedHere(node.id);
    const isRenaming = renamingId === node.id;
    const isLocked = !isFolder && lockedEntryIds.has(node.id);
    // Both folders and entries accept drops (entries become parents of nested entries).
    const isDragOver = dragOverFolderId === node.id;
    const iconType = isFolder ? "folder" : node.entryType!;
    const Icon = getEntryIcon(iconType as EntryType | "folder", isExpanded, node.customIcon, node.credentialType);
    const colorResult = getEntryColor(iconType as EntryType | "folder", node.customColor, node.credentialType);

    const stateClass = isDragOver
      ? "bg-(--c-drop-bg)! outline outline-1 -outline-offset-1 outline-accent text-ink-secondary!"
      : isLocked && !isSelected
        ? "opacity-60 text-ink-faint!"
        : "";

    return (
      <div key={node.id}>
        <TreeRow
          depth={depth}
          expanded={isExpandable ? isExpanded : undefined}
          onToggle={() => {
            setSelectedEntry(node.id);
            toggleFolder(node.id);
          }}
          selected={isSelected}
          leading={<Icon size={16} className={`flex-shrink-0 ${colorResult.className ?? ""}`} style={colorResult.style} />}
          guides={<IndentGuides depth={depth} />}
          data-node-id={node.id}
          data-selected={isSelected ? "" : undefined}
          tabIndex={node.id === tabStopId ? 0 : -1}
          className={cx("cursor-pointer whitespace-nowrap", stateClass)}
          onFocus={() => setFocusedId(node.id)}
          onClick={(e) => {
            if (e.ctrlKey || e.metaKey) {
              // Ctrl/Cmd+Click: toggle selection without toggling expand
              toggleSelectedEntry(node.id);
            } else {
              // Plain click: single select + toggle expand on any container
              setSelectedEntry(node.id);
              if (isExpandable) toggleFolder(node.id);
            }
          }}
          onDoubleClick={() => handleDoubleClick(node)}
          onContextMenu={(e) => handleContextMenu(e, node)}
          draggable={!isFlatMode}
          onDragStart={(e) => {
            // Determine items to drag
            let dragItems: Array<{ id: string; kind: string }>;

            if (isSelectedHere(node.id) && selectedEntryIds.size > 1) {
              // Dragging a selected item from multi-selection: drag all selected
              dragItems = [...selectedEntryIds].map((id) => {
                const folder = folders.find((f) => f.id === id);
                return { id, kind: folder ? "folder" : "entry" };
              });

              // Create drag image badge showing count
              const badge = document.createElement("div");
              badge.textContent = `${dragItems.length} items`;
              badge.style.cssText = "position:fixed;top:-100px;left:-100px;padding:4px 10px;border-radius:4px;background:var(--c-btn-primary-bg);color:white;font-size:12px;font-weight:600;white-space:nowrap;";
              document.body.appendChild(badge);
              e.dataTransfer.setDragImage(badge, 0, 0);
              requestAnimationFrame(() => document.body.removeChild(badge));
            } else {
              // Dragging unselected item or single item: drag just this, make it the selection
              dragItems = [{ id: node.id, kind: node.kind }];
              setSelectedEntry(node.id);
            }

            e.dataTransfer.setData("application/conduit-node", dragData(vault?.id ?? null, dragItems));
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragOver={(e) => {
            // Both folders and entries accept drops. Entries become parents
            // of nested entries (sets parent_entry_id); folders remain folders.
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDragOverFolderId(node.id);
          }}
          onDragLeave={(e) => {
            // Only clear if leaving this node (not entering a child)
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setDragOverFolderId((prev) => (prev === node.id ? null : prev));
            }
          }}
          onDrop={(e) => {
            handleDrop(e, node.id);
          }}
        >
          {isRenaming ? (
            <input
              ref={renameInputRef}
              aria-label={`Rename ${node.name}`}
              className="block h-5 w-full min-w-0 rounded-[2px] border border-(--c-focus) bg-input px-1 text-body text-ink outline-hidden"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitRename(node);
                if (e.key === "Escape") setRenamingId(null);
              }}
              onBlur={() => commitRename(node)}
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 truncate" title={node.name}>{node.name}</span>
              {vaultType === "personal" && isFront && <ConflictDot tbl={isFolder ? 2 : 1} rowId={node.id} />}
              {isLocked && (
                <LockIcon size={12} className="text-ink-faint flex-shrink-0" />
              )}
              {isFolder && vaultType === "team" && isFront && (() => {
                const effectiveRole = getEffectiveRole(node.id);
                if (effectiveRole === "viewer") {
                  return <span title="View-only" className="flex shrink-0"><LockIcon size={12} className="text-warning" /></span>;
                }
                return null;
              })()}
              {!isFolder && !isLocked && favoriteIds.has(node.id) && (
                <StarFilledIcon size={12} className="text-favorite flex-shrink-0" />
              )}
              <KnowledgeBadge info={knowledgeCounts.get(node.id)} />
              {tagRows && vault && (
                <span data-cv-hit-vault="" title={`In ${vault.name}`} className="max-w-40 shrink-0 truncate rounded bg-hover px-1.5 text-meta text-ink-muted">
                  {vault.name}
                </span>
              )}
            </span>
          )}
        </TreeRow>

        {isExpandable && isExpanded && node.children && node.children.length > 0 && (
          <div role="group">
            {node.children.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  if (tree.length === 0) {
    if (tagRows) return null;
    if (vaultType === "team" && !searchQuery && !showFavoritesOnly) {
      return (
        <div className="mt-8 text-center px-4">
          <UsersIcon size={32} className="text-ink-faint mx-auto mb-2" />
          <p className="text-body text-ink-muted">No entries in this vault yet</p>
          <p className="text-label text-ink-faint mt-1">
            Right-click here or use + above to add your first connection or credential.
          </p>
        </div>
      );
    }
    return (
      <div className="mt-4 text-center text-body text-ink-faint">
        {searchQuery
          ? "No matching entries"
          : showFavoritesOnly
            ? "No favorites yet. Right-click an entry to add one."
            : "No entries yet. Right-click here or use + above to add one."}
      </div>
    );
  }

  return (
    <div
      ref={treeRef}
      role="tree"
      aria-label={vault ? `${vault.name} entries` : "Entries"}
      aria-multiselectable="true"
      className="group/tree py-1"
      onKeyDown={handleTreeKeyDown}
      onClick={(e) => {
        // Click on empty tree area: clear selection
        if (e.target === e.currentTarget) {
          clearSelection();
        }
      }}
    >
      {isFlatMode
        ? (tree as FolderGroup[]).map((group) => renderGroup(group))
        : (tree as TreeNode[]).map((node) => renderNode(node))}

      {/* Upgrade banner when at connection limit */}
      {maxConnections !== -1 && connectionCount >= maxConnections && authMode !== 'local' && (
        <div className="mx-2 mt-2">
          <UpgradeBanner
            message={`Connection limit reached (${connectionCount}/${maxConnections})`}
            ctaLabel="Upgrade to Pro"
            onCta={() => invoke('auth_open_pricing')}
          />
        </div>
      )}

      {/* Root drop zone: drop items here to move to root level */}
      {!isFlatMode && (
        <div
          className={cx(
            // In a vault's section the next section follows, so the drop strip stays thin until a drag nears it.
            vault ? "mx-1 rounded" : "h-6 mx-1 mt-1 rounded",
            vault && (dragOverRoot ? "h-6" : "h-2"),
            dragOverRoot && "bg-(--c-drop-bg) border border-dashed border-accent",
          )}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDragOverRoot(true);
          }}
          onDragLeave={() => setDragOverRoot(false)}
          onDrop={(e) => handleDrop(e, null)}
        />
      )}

      {deleteConfirm && (() => {
        let message: string;
        if (deleteConfirm.node.kind === "folder") {
          // Count all descendants (entries + subfolders) recursively
          const descendantFolderIds = new Set<string>();
          const collectDescendants = (parentId: string) => {
            for (const f of folders) {
              if (f.parent_id === parentId && !descendantFolderIds.has(f.id)) {
                descendantFolderIds.add(f.id);
                collectDescendants(f.id);
              }
            }
          };
          collectDescendants(deleteConfirm.node.id);
          const childEntryCount = entries.filter(
            (e) => e.folder_id === deleteConfirm.node.id || (e.folder_id && descendantFolderIds.has(e.folder_id))
          ).length;
          const totalItems = descendantFolderIds.size + childEntryCount;
          message = totalItems > 0
            ? `This folder contains ${totalItems} item${totalItems !== 1 ? "s" : ""}. Are you sure you want to delete "${deleteConfirm.node.name}" and all its contents?${canRestoreDeleted ? ` ${RESTORE_HINT}` : ""}`
            : `Are you sure you want to delete the folder "${deleteConfirm.node.name}"?`;
        } else if (deleteConfirm.node.credentialType === RD_GATEWAY_CREDENTIAL_TYPE) {
          message = gatewayDeleteMessage(deleteConfirm.node.name, gatewayUsageCount(entries, deleteConfirm.node.id));
        } else {
          message = `Are you sure you want to delete "${deleteConfirm.node.name}"?`;
        }
        return (
          <ConfirmDialog
            title={`Delete ${deleteConfirm.node.kind === "folder" ? "Folder" : "Entry"}`}
            message={message}
            confirmLabel="Delete"
            variant="danger"
            onConfirm={confirmDelete}
            onCancel={() => setDeleteConfirm(null)}
          />
        );
      })()}

      {multiDeleteConfirm && (
        <ConfirmDialog
          title="Delete Selected Items"
          message={`Are you sure you want to delete ${multiDeleteConfirm.count} selected items? ${canRestoreDeleted ? RESTORE_HINT : "This cannot be undone."}`}
          confirmLabel={`Delete ${multiDeleteConfirm.count} Items`}
          variant="danger"
          onConfirm={confirmMultiDelete}
          onCancel={() => setMultiDeleteConfirm(null)}
        />
      )}

      {credPickerEntryId && (
        <CredentialPicker
          selectedId={null}
          onSelect={(credentialId) => {
            if (credentialId) {
              openEntryWithCredential(credPickerEntryId, credentialId);
            }
            setCredPickerEntryId(null);
          }}
          onClose={() => setCredPickerEntryId(null)}
        />
      )}

      {moving && (
        <MoveToDialog
          title={`Move ${moving.name}`}
          folders={folders}
          excluded={new Set(moving.kind === "folder" ? [moving.id] : [])}
          currentId={moving.kind === "folder" ? (folders.find((f) => f.id === moving.id)?.parent_id ?? null) : (entries.find((en) => en.id === moving.id)?.folder_id ?? null)}
          onPick={(folderId) => void moveItems([{ id: moving.id, kind: moving.kind }], folderId)}
          onClose={() => setMoving(null)}
        />
      )}

      {newArticleFor && (
        <NewArticleDialog
          scope={"folderId" in newArticleFor ? "folder" : "asset"}
          entryId={"entryId" in newArticleFor ? newArticleFor.entryId : undefined}
          folderId={"folderId" in newArticleFor ? newArticleFor.folderId : undefined}
          onClose={() => setNewArticleFor(null)}
        />
      )}
    </div>
  );
}
