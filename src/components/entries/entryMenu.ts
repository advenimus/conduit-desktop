import type { PopupMenuItem } from "../../utils/contextMenu";
import { SEE_PLANS } from "../../lib/plans";
import { newEntrySubmenu, newFolderItem, newHereSubmenu } from "./createMenu";

/** What the right-click menu of one entry depends on. */
export interface EntryMenuFacts {
  locked: boolean;
  /** Opens a session (every type but a credential). */
  isConnection: boolean;
  isWeb: boolean;
  canStartChat: boolean;
  canEdit: boolean;
  isAdmin: boolean;
  hasHost: boolean;
  hasUsername: boolean;
  hasTotp: boolean;
  isFavorite: boolean;
  inFolder: boolean;
  /** The entry has a session to go to. */
  hasSession?: boolean;
  /** It can run a second one beside it. */
  canOpenAnother?: boolean;
}

const SEPARATOR = (id: string): PopupMenuItem => ({ id, label: "", type: "separator" });
const withoutIcon = ({ id, label, children }: PopupMenuItem): PopupMenuItem => ({ id, label, children });
const DELETE: PopupMenuItem = { id: "delete", label: "Delete", variant: "danger", icon: "trash" };

// Icons mark only the items people look for first (open, chat, edit, delete); the rest are plain words.
export function entryMenuItems(f: EntryMenuFacts): PopupMenuItem[] {
  if (f.locked) {
    return [{ id: "see_plans", label: SEE_PLANS }, ...(f.isAdmin ? [SEPARATOR("sep1"), DELETE] : [])];
  }

  const items: PopupMenuItem[] = [];
  if (f.isConnection) {
    if (f.hasSession) {
      items.push({ id: "go_to_session", label: "Go to session", icon: "arrowRight" });
      if (f.canOpenAnother) items.push({ id: "open", label: "Open new session" });
    } else {
      items.push({ id: "open", label: "Open session", icon: "playerPlay" });
    }
    items.push({
      id: "open_with",
      label: "Open with",
      children: [
        { id: "open_external", label: "Open external" },
        ...(f.isWeb ? [] : [{ id: "open_with_credential", label: "Open with credential…" }]),
      ],
    });
    if (f.canStartChat) items.push({ id: "start_chat", label: "Start a chat about this entry", icon: "messageChatbot" });
  }
  items.push({ id: "view_info", label: "View info" });
  items.push(SEPARATOR("sep0"));
  if (f.canEdit) items.push({ id: "edit", label: "Edit", icon: "pencil" });

  const copy: PopupMenuItem[] = [
    ...(f.isConnection && f.hasHost ? [{ id: "copy_host", label: "Host" }] : []),
    ...(f.hasUsername ? [{ id: "copy_username", label: "Username" }] : []),
    { id: "copy_password", label: "Password" },
    ...(f.hasTotp ? [{ id: "copy_otp", label: "One-time password" }] : []),
  ];
  items.push({ id: "copy", label: "Copy", children: copy });
  items.push({
    id: "autotype",
    label: "Auto-type",
    children: [
      { id: "autotype_username", label: "Type username" },
      { id: "autotype_password", label: "Type password" },
      { id: "autotype_username_tab_password", label: "Type both (Tab between)" },
    ],
  });

  items.push(SEPARATOR("sep1"));
  items.push({ id: "favorite", label: f.isFavorite ? "Remove from favorites" : "Favorite" });
  if (f.canEdit) {
    items.push({ id: "rename", label: "Rename" });
    items.push({ id: "move_to", label: "Move to..." });
    items.push({ id: "duplicate", label: "Duplicate" });
    items.push({ id: "new_article", label: "Add knowledge article" });
    items.push(SEPARATOR("sep_new"));
    items.push(withoutIcon(newHereSubmenu(f.inFolder ? "New in this folder" : "New at top level")));
  }
  if (f.isAdmin) items.push(SEPARATOR("sep2"), DELETE);
  return items;
}

/** What the right-click menu of one folder depends on. */
export interface FolderMenuFacts {
  canEdit: boolean;
  canManagePermissions: boolean;
  isAdmin: boolean;
}

// Same rule as the entry menu: icons only on New entry, New folder, Edit and Delete; entry types keep their glyphs.
export function folderMenuItems(f: FolderMenuFacts): PopupMenuItem[] {
  const items: PopupMenuItem[] = [{ id: "view_info", label: "View info" }];
  if (f.canEdit) {
    items.push(
      SEPARATOR("sep_info"),
      newEntrySubmenu(),
      newFolderItem(),
      { id: "new_article", label: "Add knowledge article" },
      SEPARATOR("sep1"),
      { id: "edit_folder", label: "Edit", icon: "pencil" },
      { id: "rename", label: "Rename" },
      { id: "move_to", label: "Move to..." },
    );
  }
  if (f.canManagePermissions) items.push(SEPARATOR("sep_perms"), { id: "manage_permissions", label: "Manage permissions" });
  if (f.isAdmin) items.push(SEPARATOR("sep2"), DELETE);
  return items;
}

/** The menu of a multi-item selection. */
export function multiSelectMenuItems(count: number): PopupMenuItem[] {
  return [
    { id: "header", label: `${count} items selected`, type: "header" },
    { id: "delete_multi", label: `Delete ${count} items`, variant: "danger", icon: "trash" },
  ];
}
