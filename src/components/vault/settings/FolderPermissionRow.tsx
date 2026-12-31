import { Button, IconButton, ListRow, Select, Spinner } from "@conduit/design-system";
import { ChevronDownIcon, ChevronRightIcon, FolderIcon, FolderOpenIcon } from "@conduit/design-system/icons";
import type { FolderPermission, TeamVaultMember } from "../../../stores/teamStore";
import { titleWhenCut } from "../../../lib/cutTitle";
import { roleLabel, type VaultRole } from "./roles";

// One level of depth puts a folder's chevron under the drawing of the folder above it.
const LEVEL_PX = 24;
/** A row's own side space, and from its start to the first letter of its name (8px + 16px chevron + 8px + 16px folder + 8px). */
const ROW_PAD_PX = 8;
const NAME_START_PX = 56;

function FolderMark({ open }: { open: boolean }) {
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  const Folder = open ? FolderOpenIcon : FolderIcon;
  return (
    <span className="flex items-center gap-2 text-ink-muted">
      <Chevron size={16} />
      <Folder size={16} />
    </span>
  );
}

interface FolderPermissionRowProps {
  folderId: string;
  name: string;
  depth: number;
  expanded: boolean;
  count: number;
  perms: readonly FolderPermission[];
  loading: boolean;
  canEdit: boolean;
  /** The key of the action at work, so the row of a removed override shows it. */
  removing: string | null;
  adding: boolean;
  choices: readonly TeamVaultMember[];
  selectedUserId: string;
  selectedRole: VaultRole;
  allowedRoles: readonly VaultRole[];
  busy: boolean;
  onToggle: () => void;
  onRemove: (userId: string) => void;
  onStartAdding: () => void;
  onStopAdding: () => void;
  onUserId: (userId: string) => void;
  onRole: (role: VaultRole) => void;
  onAdd: () => void;
}

export default function FolderPermissionRow(props: FolderPermissionRowProps) {
  const { folderId, name, depth, expanded, count, perms, loading, canEdit, removing, adding } = props;

  return (
    <div>
      <ListRow
        size="lg"
        leading={<FolderMark open={expanded} />}
        meta={count > 0 && `${count} ${count === 1 ? "override" : "overrides"}`}
        onClick={props.onToggle}
        aria-expanded={expanded}
        style={{ paddingLeft: ROW_PAD_PX + depth * LEVEL_PX }}
      >
        <span className="block truncate" onPointerEnter={titleWhenCut}>
          {name}
        </span>
      </ListRow>

      {expanded && (
        <div className="pr-1 pb-2" style={{ paddingLeft: NAME_START_PX + depth * LEVEL_PX }}>
          {loading ? (
            <div className="flex h-row items-center">
              <Spinner size={16} className="text-ink-muted" />
            </div>
          ) : perms.length === 0 && !adding ? (
            <p className="flex min-h-row items-center text-meta text-ink-muted">Members use their vault role in this folder.</p>
          ) : (
            perms.map((perm) => (
              <div key={perm.id} className="flex h-row items-center gap-3">
                <p className="min-w-0 flex-1 truncate text-ink" onPointerEnter={titleWhenCut}>
                  {perm.user_display_name ?? perm.user_email ?? "Unknown"}
                </p>
                <span className="text-meta text-ink-muted">{roleLabel(perm.role)}</span>
                {canEdit &&
                  (removing === `remove-${folderId}-${perm.user_id}` ? (
                    <span className="flex size-6 shrink-0 items-center justify-center">
                      <Spinner size={16} className="text-ink-muted" />
                    </span>
                  ) : (
                    <IconButton size="sm" icon="trash" tone="danger" label="Remove override" onClick={() => props.onRemove(perm.user_id)} />
                  ))}
              </div>
            ))
          )}

          {canEdit &&
            (adding ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-2">
                <Select value={props.selectedUserId} onChange={(e) => props.onUserId(e.target.value)} wrapperClassName="flex-[1_1_10rem]">
                  <option value="">Choose a member</option>
                  {props.choices.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.user_display_name ?? m.user_email ?? m.user_id}
                    </option>
                  ))}
                </Select>
                <div className="w-24 shrink-0">
                  <Select value={props.selectedRole} onChange={(e) => props.onRole(e.target.value as VaultRole)}>
                    {props.allowedRoles.map((r) => (
                      <option key={r} value={r}>
                        {roleLabel(r)}
                      </option>
                    ))}
                  </Select>
                </div>
                <Button onClick={props.onAdd} disabled={!props.selectedUserId} loading={props.busy}>
                  Add
                </Button>
                <Button variant="ghost" onClick={props.onStopAdding}>
                  Cancel
                </Button>
              </div>
            ) : (
              <div className="flex min-h-row items-center">
                <Button variant="link" size="sm" icon="plus" onClick={props.onStartAdding} disabled={props.choices.length === 0}>
                  Add override
                </Button>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
