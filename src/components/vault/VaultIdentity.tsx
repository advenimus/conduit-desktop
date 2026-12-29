import type { ReactNode } from "react";
import { IconChip } from "@conduit/design-system";

interface VaultIdentityProps {
  name: string;
  /** A personal vault's file: its whole path is the name's tooltip, and the name's ending is quiet. */
  path?: string;
  team?: boolean;
  /** One quiet line under the name. */
  status?: ReactNode;
}

/** Where a file name's ending starts; its length when it has none. */
function endingAt(fileName: string): number {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? dot : fileName.length;
}

/** Which vault a dialog is about: its chip, its whole name and one line. */
export default function VaultIdentity({ name, path, team = false, status }: VaultIdentityProps) {
  const end = path ? endingAt(name) : name.length;
  return (
    <div className="flex items-center gap-3">
      <IconChip icon={team ? "users" : "lock"} />
      <div className="min-w-0 flex-1">
        <p className="text-heading font-medium text-ink" title={path}>
          {name.slice(0, end)}
          {end < name.length && <span className="text-ink-muted">{name.slice(end)}</span>}
        </p>
        {status && <p className="text-meta text-pretty text-ink-muted">{status}</p>}
      </div>
    </div>
  );
}
