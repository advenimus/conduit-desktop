import { fireEvent, screen } from "@testing-library/react";

/** Opens the "..." menu under the nth message of yours (0 is the first) and returns its items by name. */
export function openMessageMenu(index: number): HTMLElement {
  fireEvent.click(screen.getAllByRole("button", { name: "Message actions" })[index]);
  return screen.getByRole("menu", { name: "Message actions" });
}
