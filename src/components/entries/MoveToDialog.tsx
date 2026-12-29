import type { FolderData } from "../../types/entry";
import { Dialog, DialogBody, DialogHeader, ListRow, TREE_INDENT_PX } from "@conduit/design-system";
import { HomeIcon } from "@conduit/design-system/icons";
import { getEntryColor, getEntryIcon } from "./entryIcons";
import { titleWhenCut } from "../../lib/cutTitle";

export interface MoveTarget {
  /** The folder's id; null is the top level of the vault. */
  readonly id: string | null;
  readonly name: string;
  readonly depth: number;
  /** A folder being moved and everything inside it cannot take it. */
  readonly blocked: boolean;
  /** The drawing and color a person set on the folder. */
  readonly icon?: string | null;
  readonly color?: string | null;
}

const TOP_LEVEL = "Top level";
/** A row's own space on the left, and from there to the middle of its 16px drawing. */
const ROW_INSET_PX = 8;
const DRAWING_MIDDLE_PX = ROW_INSET_PX + 8;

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
      targets.push({ id: folder.id, name: folder.name, depth, blocked: isBlocked, icon: folder.icon, color: folder.color });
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
    <Dialog open title={title} width={384} short closeOnScrim onClose={onClose} layout="custom">
      <DialogHeader />
      <DialogBody>
        {/* One box, so no space opens between the rows and the lines run on; its rows' drawings start under the title. */}
        <div className="-mx-2">
          {targets.map((target) => (
            <div key={target.id ?? "top"} className="relative">
              {Array.from({ length: target.depth }, (_, level) => (
                <span
                  key={level}
                  data-indent-guide=""
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 w-px bg-line forced-colors:bg-[CanvasText]"
                  style={{ left: DRAWING_MIDDLE_PX + level * TREE_INDENT_PX }}
                />
              ))}
              <TargetRow
                target={target}
                here={target.id === currentId}
                onPick={() => {
                  onPick(target.id);
                  onClose();
                }}
              />
            </div>
          ))}
        </div>
      </DialogBody>
    </Dialog>
  );
}

function TargetRow({ target, here, onPick }: { target: MoveTarget; here: boolean; onPick: () => void }) {
  const Drawing = target.id === null ? HomeIcon : getEntryIcon("folder", false, target.icon);
  const color = getEntryColor("folder", target.color);
  return (
    <ListRow
      leading={<Drawing size={16} className={color.className} style={color.style} />}
      disabled={target.blocked || here}
      title={here ? "It is here now" : target.blocked ? "A folder cannot move into itself" : undefined}
      style={{ paddingLeft: ROW_INSET_PX + target.depth * TREE_INDENT_PX }}
      meta={here ? "Here now" : undefined}
      onClick={onPick}
    >
      <span className="block truncate" onPointerEnter={titleWhenCut}>
        {target.name}
      </span>
    </ListRow>
  );
}
