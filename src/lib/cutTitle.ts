import type { PointerEvent } from "react";

/** For a line that ends in "..." when it is cut: under the pointer it then says the whole text, and has no tooltip otherwise. */
export function titleWhenCut({ currentTarget: line }: PointerEvent<HTMLElement>): void {
  if (line.scrollWidth > line.clientWidth) line.title = line.textContent ?? "";
  else line.removeAttribute("title");
}
