import type { PointerEvent } from "react";

/** For words that end in "..." when they are cut: under the pointer they then say the whole text, and have no tooltip otherwise. */
export function titleWhenCut({ currentTarget: line }: PointerEvent<HTMLElement>): void {
  if (line.scrollWidth > line.clientWidth) line.title = line.textContent ?? "";
  else line.removeAttribute("title");
}
