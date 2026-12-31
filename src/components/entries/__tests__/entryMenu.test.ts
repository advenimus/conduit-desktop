import { describe, expect, it } from "vitest";
import type { PopupMenuItem } from "../../../utils/contextMenu";
import { entryMenuItems, folderMenuItems, multiSelectMenuItems, type EntryMenuFacts } from "../entryMenu";

const SSH: EntryMenuFacts = {
  locked: false,
  isConnection: true,
  isWeb: false,
  canStartChat: true,
  canEdit: true,
  isAdmin: true,
  hasHost: true,
  hasUsername: true,
  hasTotp: false,
  isFavorite: false,
  inFolder: true,
};

const walk = (items: readonly PopupMenuItem[]): PopupMenuItem[] => items.flatMap((i) => [i, ...walk(i.children ?? [])]);
const byId = (items: readonly PopupMenuItem[], id: string) => walk(items).find((i) => i.id === id);

describe("entry menu", () => {
  it("puts icons only on Open session, Start a chat, Edit and Delete; entry types keep their glyphs", () => {
    const items = entryMenuItems(SSH);
    const outsideTypes = walk(items.map((i) => (i.id === "new_here" ? { ...i, children: [] } : i)));
    expect(outsideTypes.filter((i) => i.icon).map((i) => i.id)).toEqual(["open", "start_chat", "edit", "delete"]);
    expect(byId(items, "new_here")?.children?.find((c) => c.label === "SSH")?.icon).toBe("terminal");
  });

  it("moves the icon to Go to session when the entry has a session", () => {
    const items = entryMenuItems({ ...SSH, hasSession: true, canOpenAnother: true });
    const outsideTypes = walk(items.map((i) => (i.id === "new_here" ? { ...i, children: [] } : i)));
    expect(outsideTypes.filter((i) => i.icon).map((i) => i.id)).toEqual(["go_to_session", "start_chat", "edit", "delete"]);
  });

  it("leads with Go to session when the entry has one, then Open new session where a second is possible", () => {
    const labels = (items: PopupMenuItem[]) => items.slice(0, 3).map((i) => i.label);
    expect(labels(entryMenuItems({ ...SSH, hasSession: true, canOpenAnother: true }))).toEqual(["Go to session", "Open new session", "Open with"]);
    expect(labels(entryMenuItems({ ...SSH, hasSession: true, canOpenAnother: false }))).toEqual(["Go to session", "Open with", "Start a chat about this entry"]);
    expect(labels(entryMenuItems({ ...SSH, hasSession: false, canOpenAnother: true }))).toEqual(["Open session", "Open with", "Start a chat about this entry"]);
  });

  it("groups the copy actions under one Copy submenu with the same ids", () => {
    const items = entryMenuItems({ ...SSH, hasTotp: true });
    expect(items.filter((i) => i.id.startsWith("copy_"))).toEqual([]);
    expect(byId(items, "copy")?.children?.map((c) => [c.id, c.label])).toEqual([
      ["copy_host", "Host"],
      ["copy_username", "Username"],
      ["copy_password", "Password"],
      ["copy_otp", "One-time password"],
    ]);
  });

  it("leaves out Host and Username when the entry has none", () => {
    const items = entryMenuItems({ ...SSH, isConnection: false, hasHost: true, hasUsername: false });
    expect(byId(items, "copy")?.children?.map((c) => c.id)).toEqual(["copy_password"]);
  });

  it("says Remove from favorites for a favorite", () => {
    expect(byId(entryMenuItems({ ...SSH, isFavorite: true }), "favorite")?.label).toBe("Remove from favorites");
    expect(byId(entryMenuItems(SSH), "favorite")?.label).toBe("Favorite");
  });

  it("gives a locked entry See plans and, for an admin, Delete", () => {
    expect(entryMenuItems({ ...SSH, locked: true }).map((i) => i.id)).toEqual(["see_plans", "sep1", "delete"]);
    expect(entryMenuItems({ ...SSH, locked: true, isAdmin: false }).map((i) => i.id)).toEqual(["see_plans"]);
  });

  it("names a multi-selection delete in sentence case", () => {
    expect(multiSelectMenuItems(3)[1].label).toBe("Delete 3 items");
  });

  it("says how many items are selected, as a heading and not as a loose line", () => {
    expect(multiSelectMenuItems(2)[0]).toEqual({ id: "header", label: "2 items selected", type: "header" });
  });
});

describe("folder menu", () => {
  const ALL = { canEdit: true, canManagePermissions: true, isAdmin: true };

  it("puts icons only on New entry, New folder, Edit and Delete; entry types keep their glyphs", () => {
    const items = folderMenuItems(ALL);
    const outsideTypes = walk(items.map((i) => (i.id === "new_entry" ? { ...i, children: [] } : i)));
    expect(outsideTypes.filter((i) => i.icon).map((i) => i.id)).toEqual(["new_entry", "new_folder", "edit_folder", "delete"]);
    expect(byId(items, "new_entry")?.children?.find((c) => c.label === "SSH")?.icon).toBe("terminal");
  });

  it("groups view, create, change, permissions and delete in sentence case", () => {
    const items = folderMenuItems(ALL);
    expect(items.map((i) => (i.type === "separator" ? "|" : i.label))).toEqual([
      "View info", "|", "New entry", "New folder", "Add knowledge article", "|", "Edit", "Rename", "Move to...", "|", "Manage permissions", "|", "Delete",
    ]);
  });

  it("gives a viewer View info alone", () => {
    expect(folderMenuItems({ canEdit: false, canManagePermissions: false, isAdmin: false }).map((i) => i.id)).toEqual(["view_info"]);
  });
});
