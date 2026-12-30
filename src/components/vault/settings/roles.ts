export type VaultRole = "admin" | "editor" | "viewer";

const ROLE_RANK: Record<VaultRole, number> = { admin: 3, editor: 2, viewer: 1 };

export const ROLE_OPTIONS: ReadonlyArray<VaultRole> = ["admin", "editor", "viewer"];

const ROLE_LABEL: Record<string, string> = { admin: "Admin", editor: "Editor", viewer: "Viewer" };

export function roleLabel(role: string): string {
  return ROLE_LABEL[role] ?? role;
}

/** Return roles at or below the given ceiling role. */
export function rolesAtOrBelow(ceiling: VaultRole): VaultRole[] {
  const rank = ROLE_RANK[ceiling];
  return ROLE_OPTIONS.filter((r) => ROLE_RANK[r] <= rank);
}
