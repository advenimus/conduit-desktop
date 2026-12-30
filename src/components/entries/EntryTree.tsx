import { useKnowledgeCounts } from "../knowledge/KnowledgeBadge";
import NewArticleDialog from "../knowledge/NewArticleDialog";
import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { useEntryStore, vaultEntriesOf } from "../../stores/entryStore";
import { lockedConnectionIds, useTierStore } from "../../stores/tierStore";
import { useShallow } from "zustand/react/shallow";
import { dragData, dragVaultType, isFromAnotherVault, parseDragData, type DraggedItem } from "./treeDrag";
import { useVaultStore } from "../../stores/vaultStore";
import { useTeamStore } from "../../stores/teamStore";
import { useSyncStore } from "../../stores/syncStore";
import { activeStatus } from "../../stores/sync-reducers";
import { useAuthStore } from "../../stores/authStore";
import { invoke } from "../../lib/electron";
import { gatewayDeleteMessage, gatewayUsageCount } from "./gatewayForm";
import { GONE_MANY, GONE_ONE, RESTORE_MANY, RESTORE_ONE, folderDeleteMessage } from "./deleteCopy";
import { RD_GATEWAY_CREDENTIAL_TYPE } from "../../lib/rdpGateway";
import ConfirmDialog from "../common/ConfirmDialog";
import { showContextMenu, type PopupMenuItem } from "../../utils/contextMenu";
import { isAsset, startChatAboutAsset } from "../../lib/startChatAboutAsset";
import { canOpenSecondSession, findEntrySession, openOrShowEntry } from "../../lib/entrySessions";
import { parseCreateAction, runCreateAction } from "./createMenu";
import { entryMenuItems, folderMenuItems, multiSelectMenuItems } from "./entryMenu";
import { copyEntryPassword, copyEntrySecret, typeEntryLogin } from "../../lib/entryLogin";
import { toast } from "../common/Toast";
import { openDashboardForEntry, openFolderView } from "../../lib/openDashboard";
import SeePlansLink from "../upgrade/SeePlansLink";
import { openPlans, seePlansToastAction } from "../../lib/plans";
import CredentialPicker from "../vault/CredentialPicker";
import type { EntryMeta, FolderData } from "../../types/entry";
import { EmptyState } from "@conduit/design-system";
import { rowAfterRemoving, treeKeyAction, visibleRows, type NavRow } from "./treeNav";
import MoveToDialog from "./MoveToDialog";
import FolderGroupRows from "./tree/FolderGroupRows";
import TreeNodeRow from "./tree/TreeNodeRow";
import { showDragBadge } from "./tree/dragBadge";
import RootDropZone from "./tree/RootDropZone";
import { isExpandableNode, type FolderGroup, type TreeNode } from "./tree/treeNode";
import { useRowActions } from "./tree/useRowActions";
import { useRowFacts } from "./tree/useRowFacts";
import { vaultInvoke } from "../../lib/vaultInvoke";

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

const canEditWith = (role: string) => role === "admin" || role === "editor";

const MOVE_ACROSS_VAULTS_MESSAGE = "Entries move only within their own vault.";

function rowElement(root: HTMLElement | null, id: string): HTMLElement | null {
  return Array.from(root?.querySelectorAll<HTMLElement>("[data-node-id]") ?? []).find((el) => el.dataset.nodeId === id) ?? null;
}

/** What had the focus left the page: the page itself has it now. */
const isFocusLost = () => !document.activeElement || document.activeElement === document.body;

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
  const facts = useRowFacts(vault?.id ?? frontId, entries, folders);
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
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [credPickerEntryId, setCredPickerEntryId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [moving, setMoving] = useState<TreeNode | null>(null);
  /** The rows to hand the focus to once a step took away the row that had it, the best one first. */
  const [focusNext, setFocusNext] = useState<readonly string[] | null>(null);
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
    // The input is gone when a rename ends: keyboard focus goes back to the row that was renamed.
    if (renamingId) renamedRef.current = renamingId;
    else if (renamedRef.current) {
      const row = rowElement(treeRef.current, renamedRef.current);
      if (row && isFocusLost()) row.focus();
      renamedRef.current = null;
    }
  }, [renamingId]);

  useEffect(() => {
    if (!focusNext) return;
    const rows = focusNext.map((id) => rowElement(treeRef.current, id));
    const row = rows.find((el) => el !== null) ?? treeRef.current?.querySelector<HTMLElement>("[role=treeitem][tabindex='0']");
    if (isFocusLost()) row?.focus();
    setFocusNext(null);
  }, [focusNext]);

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

  // Prune deleted folder and entry ids from both expanded sets
  useEffect(() => {
    if (!vaultId) return;
    const liveIds = new Set([...folders, ...entries].map((item) => item.id));
    // Both lists arrive together, so both empty can mean not loaded yet.
    if (liveIds.size === 0) return;
    const pruneSet = (setter: typeof setExpandedAll, favMode: boolean) => {
      setter((prev) => {
        let changed = false;
        const next = new Set<string>();
        for (const id of prev) {
          if (liveIds.has(id)) {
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
  }, [folders, entries, vaultId]);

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
  }, []);

  const finishRename = (node: TreeNode, name: string | null) => {
    const trimmed = name?.trim();
    if (trimmed && trimmed !== node.name) {
      if (node.kind === "folder") {
        updateFolder(node.id, { name: trimmed });
      } else {
        updateEntry(node.id, { name: trimmed });
      }
    }
    setRenamingId(null);
  };

  const handleDelete = useCallback((node: TreeNode) => {
    setDeleteConfirm({ node });
  }, []);

  const confirmDelete = async () => {
    if (!deleteConfirm) return;
    const { node } = deleteConfirm;
    const neighbor = rowAfterRemoving(navRows, new Set([node.id]));
    if (node.kind === "folder") {
      await deleteFolder(node.id);
    } else {
      await deleteEntry(node.id);
    }
    setDeleteConfirm(null);
    if (neighbor) setFocusNext([neighbor]);
  };

  const confirmMultiDelete = async () => {
    if (!multiDeleteConfirm) return;
    const neighbor = rowAfterRemoving(navRows, new Set(multiDeleteConfirm.ids.map((item) => item.id)));
    for (const item of multiDeleteConfirm.ids) {
      if (item.kind === "folder") {
        await deleteFolder(item.id);
      } else {
        await deleteEntry(item.id);
      }
    }
    clearSelection();
    setMultiDeleteConfirm(null);
    if (neighbor) setFocusNext([neighbor]);
  };

  const handleEdit = useCallback(async (nodeId: string) => {
    await toFront();
    document.dispatchEvent(new CustomEvent("conduit:edit-entry", { detail: nodeId }));
  }, [toFront]);

  // A team role still loading counts as viewer.
  const roleIn = useCallback(
    (folderId: string | undefined) => (vaultType === "team" ? (getEffectiveRole(folderId) ?? "viewer") : "admin"),
    [vaultType, getEffectiveRole],
  );

  /** A login or gateway has nothing to connect to: its dialog opens, or its info page for someone who may only look. */
  const editOrShowInfo = useCallback(async (nodeId: string) => {
    // Team roles are known for the vault in front only.
    await toFront();
    setSelectedEntry(nodeId);
    if (canEditWith(roleIn(entries.find((e) => e.id === nodeId)?.folder_id ?? undefined))) await handleEdit(nodeId);
    else openDashboardForEntry(nodeId);
  }, [toFront, setSelectedEntry, roleIn, entries, handleEdit]);

  const handleDoubleClick = useCallback((node: TreeNode) => {
    if (node.kind !== "entry") return;
    if (isEntryLocked(node.id)) {
      toast.error("This entry is locked on your plan", { actions: [seePlansToastAction] });
      return;
    }
    if (node.entryType === "credential") {
      void editOrShowInfo(node.id);
      return;
    }
    // Double-click opens just this entry; clear multi-selection
    setSelectedEntry(node.id);
    void openOrShowEntry(node.id, callVault);
  }, [callVault, isEntryLocked, setSelectedEntry, editOrShowInfo]);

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
      const parentFolderId = item.kind === "entry"
        ? entries.find((en) => en.id === item.id)?.folder_id
        : folders.find((f) => f.id === item.id)?.parent_id;
      if (!canEditWith(roleIn(parentFolderId ?? undefined))) {
        skipped++;
        continue;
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
      toast.info(`${folderOnEntryRejected} folder${folderOnEntryRejected > 1 ? "s" : ""} skipped`, "Folders cannot be nested under entries.");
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
  }, [folders, entries, toFront, roleIn, moveEntries, moveFolders, setExpandedFolders, showFavoritesOnly, vaultId]);

  const handleDrop = useCallback(async (e: React.DragEvent, targetId: string | null) => {
    e.preventDefault();
    setDragOverFolderId(null);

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
      const selected = await showContextMenu(e.clientX, e.clientY, multiSelectMenuItems(count));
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
      const role = roleIn(node.id);
      const canEdit = canEditWith(role);

      items.push(...folderMenuItems({ canEdit, canManagePermissions: vaultType === "team" && canManagePerms(), isAdmin: role === "admin" }));
    } else {
      const entry = entries.find((en) => en.id === node.id);
      const parentFolderId = entry?.folder_id;
      const role = roleIn(parentFolderId ?? undefined);
      const canEdit = canEditWith(role);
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

      items.push(...entryMenuItems({
        locked,
        isConnection,
        isWeb: node.entryType === "web",
        canStartChat: Boolean(vault) && isAsset(node.entryType),
        canEdit,
        isAdmin: role === "admin",
        hasHost: Boolean(entry?.host),
        hasUsername: Boolean(entry?.username || entry?.credential_id),
        hasTotp,
        isFavorite: Boolean(entry?.is_favorite),
        inFolder: Boolean(parentFolderId),
        hasSession: findEntrySession(node.id, callVault) !== null,
        canOpenAnother: canOpenSecondSession(node.entryType),
      }));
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
      case "see_plans":
        openPlans();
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
      case "go_to_session":
        void openOrShowEntry(node.id, callVault);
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
  }, [entries, isSelectedHere, toFront, callVault, selectedEntryIds, setSelectedEntry, openEntry, openEntryWithCredential, startRename, handleDelete, handleEdit, handleCopyHost, handleCopyUsername, handleCopyPassword, handleToggleFavorite, duplicateEntry, isEntryLocked, vaultType, roleIn, canManagePerms, getEntry]);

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
    const folderId = node.kind === "folder" ? node.id : (entries.find((en) => en.id === node.id)?.folder_id ?? undefined);
    return canEditWith(roleIn(folderId));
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
        else void toFront().then(() => openDashboardForEntry(id));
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

  const rowActions = useRowActions({
    toggle: (node) => {
      setSelectedEntry(node.id);
      toggleFolder(node.id);
    },
    click: (node, e) => {
      if (e.ctrlKey || e.metaKey) {
        // Ctrl/Cmd+Click: toggle selection without toggling expand
        toggleSelectedEntry(node.id);
        return;
      }
      // Plain click: single select + toggle expand on any container
      setSelectedEntry(node.id);
      if (isExpandableNode(node)) toggleFolder(node.id);
    },
    doubleClick: handleDoubleClick,
    menu: (node, e) => void handleContextMenu(e, node),
    focus: (node) => setFocusedId(node.id),
    renamed: finishRename,
    dragStart: (node, e) => {
      let dragItems: DraggedItem[];
      if (isSelectedHere(node.id) && selectedEntryIds.size > 1) {
        // Dragging a selected item from multi-selection: drag all selected
        dragItems = [...selectedEntryIds].map((id) => ({ id, kind: folders.some((f) => f.id === id) ? "folder" : "entry" }));
        showDragBadge(e.dataTransfer, dragItems.length);
      } else {
        // Dragging unselected item or single item: drag just this, make it the selection
        dragItems = [{ id: node.id, kind: node.kind }];
        setSelectedEntry(node.id);
      }
      e.dataTransfer.setData("application/conduit-node", dragData(vault?.id ?? null, dragItems));
      e.dataTransfer.setData(dragVaultType(vault?.id ?? null), "1");
      e.dataTransfer.effectAllowed = "move";
    },
    // Both folders and entries accept drops: a dropped entry goes into the folder, or under the entry.
    // A row of another vault gets no mark, but its drop still arrives, to say why nothing moved.
    dragOver: (node, e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setDragOverFolderId(isFromAnotherVault(e.dataTransfer.types, vault?.id ?? null) ? null : node.id);
    },
    dragLeave: (node, e) => {
      // Only clear if leaving this node (not entering a child)
      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
        setDragOverFolderId((prev) => (prev === node.id ? null : prev));
      }
    },
    drop: (node, e) => void handleDrop(e, node.id),
  });

  const vaultTag = tagRows && vault ? vault.name : null;
  const isTeam = vaultType === "team";

  const renderNode = (node: TreeNode, depth: number = 0) => {
    const isFolder = node.kind === "folder";
    const isExpanded = expandedFolders.has(node.id);
    const address = facts.addresses.get(node.id);
    return (
      <div key={node.id}>
        <TreeNodeRow
          node={node}
          depth={depth}
          expanded={isExpanded}
          selected={isSelectedHere(node.id)}
          tabStop={node.id === tabStopId}
          dropTarget={dragOverFolderId === node.id}
          draggable={!isFlatMode}
          renaming={renamingId === node.id}
          locked={!isFolder && lockedEntryIds.has(node.id)}
          favorite={favoriteIds.has(node.id)}
          viewOnly={isFolder && isTeam && isFront && getEffectiveRole(node.id) === "viewer"}
          showsConflicts={!isTeam && isFront}
          live={facts.open.has(node.id)}
          address={address}
          roomForAddress={address !== undefined && facts.hasRoomFor(address, depth)}
          count={isFolder ? facts.counts.get(node.id) : undefined}
          knowledge={knowledgeCounts.get(node.id)}
          vaultTag={vaultTag}
          actions={rowActions}
        />
        {isExpanded && node.children && node.children.length > 0 && (
          <div role="group">{node.children.map((child) => renderNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  if (tree.length === 0) {
    if (tagRows) return null;
    const empty = searchQuery
      ? "No matching entries"
      : showFavoritesOnly
        ? "No favorites yet"
        : "No entries yet";
    // The words start under the vault's name. The how-to sits in the tip: the narrow panel would wrap it onto a second line.
    const hint = searchQuery || showFavoritesOnly ? undefined : "Right-click or use + to add an entry";
    return <EmptyState compact title={empty} titleProps={{ title: hint }} flush className="mr-2 ml-7" />;
  }

  return (
    <div
      ref={treeRef}
      role="tree"
      aria-label={vault ? `${vault.name} entries` : "Entries"}
      aria-multiselectable="true"
      className={isFlatMode ? undefined : "pt-0.5"}
      onKeyDown={handleTreeKeyDown}
      onClick={(e) => {
        // Click on empty tree area: clear selection
        if (e.target === e.currentTarget) {
          clearSelection();
        }
      }}
    >
      {isFlatMode
        ? (tree as FolderGroup[]).map((group) => (
            <FolderGroupRows key={group.path} path={group.path}>
              {group.entries.map((node) => renderNode(node))}
            </FolderGroupRows>
          ))
        : (tree as TreeNode[]).map((node) => renderNode(node))}

      {/* Quiet plans link when at the connection limit */}
      {maxConnections !== -1 && connectionCount >= maxConnections && authMode !== 'local' && (
        <p data-cv-connection-limit="" className="mx-2 mt-2 text-meta text-ink-muted">
          Connection limit reached ({connectionCount}/{maxConnections}). <SeePlansLink />
        </p>
      )}

      {!isFlatMode && <RootDropZone vaultId={vault?.id ?? null} onDrop={(e) => void handleDrop(e, null)} />}

      {deleteConfirm && (() => {
        const { node } = deleteConfirm;
        let message: string;
        if (node.kind === "folder") {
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
          collectDescendants(node.id);
          const childEntryCount = entries.filter(
            (e) => e.folder_id === node.id || (e.folder_id && descendantFolderIds.has(e.folder_id))
          ).length;
          message = folderDeleteMessage(descendantFolderIds.size + childEntryCount, canRestoreDeleted);
        } else if (node.credentialType === RD_GATEWAY_CREDENTIAL_TYPE) {
          message = gatewayDeleteMessage(gatewayUsageCount(entries, node.id), canRestoreDeleted);
        } else {
          message = canRestoreDeleted ? RESTORE_ONE : GONE_ONE;
        }
        return (
          <ConfirmDialog
            title={`Delete ${node.name}?`}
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
          title={`Delete ${multiDeleteConfirm.count} items?`}
          message={canRestoreDeleted ? RESTORE_MANY : GONE_MANY}
          confirmLabel={`Delete ${multiDeleteConfirm.count} items`}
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
          onPick={(folderId) => {
            const { id, kind } = moving;
            void moveItems([{ id, kind }], folderId).then(() => setFocusNext(folderId === null ? [id] : [id, folderId]));
          }}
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
