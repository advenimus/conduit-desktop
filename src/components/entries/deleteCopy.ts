// The body of a delete confirm says where the item goes: Recently deleted when the vault keeps deleted
// items (a synced personal vault), otherwise nowhere.

export const RESTORE_ONE = "You can bring it back from Recently deleted in Settings, Sync.";
export const GONE_ONE = "It is removed for good.";
export const RESTORE_MANY = "You can bring them back from Recently deleted in Settings, Sync.";
export const GONE_MANY = "They are removed for good.";

export function folderDeleteMessage(itemCount: number, canRestore: boolean): string {
  if (itemCount === 0) return canRestore ? RESTORE_ONE : GONE_ONE;
  const items = `${itemCount} item${itemCount === 1 ? "" : "s"}`;
  return canRestore
    ? `The ${items} in it go too; you can bring them back from Recently deleted in Settings, Sync.`
    : `The ${items} in it go too, and none of it can be brought back.`;
}
