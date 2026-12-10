import type { FolderData } from "../../types/entry";
import { Dialog, DialogBody, DialogHeader, ListRow, TREE_INDENT_PX } from "../ui";

export interface MoveTarget {
  /** The folder's id; null is the top level of the vault. */
  readonly id: string | null;
  readonly name: string;
  readonly depth: number;
  /** A folder being moved and everything inside it cannot take it. */
  readonly blocked: boolean;
}

const TOP_LEVEL = "Top level";

/** The top level, then every folder under its parent in the tree's own order. `excluded` folders and what is inside them are blocked. */
export function moveTargets(folders: readonly FolderData[], excluded: ReadonlySet<string>): MoveTarget[] {
  const byParent = new Map<string | null, FolderData[]>();
  for (const folder of folders) {
    const siblings = byParent.get(folder.parent_id ?? null) ?? [];
    siblings.push(folder);
    byParent.set(folder.parent_id ?? null, siblings);
  }
  const targets: MoveTarget[] = [{ id: null, name: TOP_LEVEL, depth: 0, blocked: false }];
  const walk = (parent: string | null, depth: number, blocked: boolean) => {
    const siblings = [...(byParent.get(parent) ?? [])].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
    for (const folder of siblings) {
      const isBlocked = blocked || excluded.has(folder.id);
      targets.push({ id: folder.id, name: folder.name, depth, blocked: isBlocked });
      walk(folder.id, depth + 1, isBlocked);
    }
  };
  walk(null, 0, false);
  return targets;
}

interface MoveToDialogProps {
  title: string;
  folders: readonly FolderData[];
  /** Folders being moved: they and what is inside them are not offered. */
  excluded: ReadonlySet<string>;
  /** Where the item is now, which is not offered as a place to move to. */
  currentId: string | null;
  onPick: (folderId: string | null) => void;
  onClose: () => void;
}

/** A list of the vault's folders to move one entry or folder into: the keyboard's way to do what dragging does. */
export default function MoveToDialog({ title, folders, excluded, currentId, onPick, onClose }: MoveToDialogProps) {
  const targets = moveTargets(folders, excluded);
  return (
    <Dialog open title={title} icon="folderOpen" width={384} style={{ maxHeight: "60vh" }} closeOnScrim onClose={onClose} layout="custom">
      <DialogHeader />
      <DialogBody className="p-1">
        {targets.map((target) => {
          const here = target.id === currentId;
          return (
            <ListRow
              key={target.id ?? "top"}
              leading={target.id === null ? "home" : "folder"}
              disabled={target.blocked || here}
              title={here ? "It is here now" : target.blocked ? "A folder cannot move into itself" : undefined}
              style={{ paddingLeft: 8 + target.depth * TREE_INDENT_PX }}
              meta={here ? "Here now" : undefined}
              onClick={() => {
                onPick(target.id);
                onClose();
              }}
            >
              {target.name}
            </ListRow>
          );
        })}
      </DialogBody>
    </Dialog>
  );
}
