import type { SchemeId } from "./schemes";

export type ResolvedMode = "dark" | "light";

export function applyAppearanceAttributes(root: HTMLElement, look: { mode: ResolvedMode; scheme: SchemeId }): void {
  const other: ResolvedMode = look.mode === "dark" ? "light" : "dark";
  root.classList.remove(other);
  root.classList.add(look.mode);
  if (root.getAttribute("data-scheme") !== look.scheme) root.setAttribute("data-scheme", look.scheme);
}
