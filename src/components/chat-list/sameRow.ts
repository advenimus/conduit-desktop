import { shallow } from "zustand/shallow";

/**
 * For `memo` on the rows of the chat list, which builds its entries afresh each time it draws: true
 * when every prop is what it was, or a copy with the same fields.
 */
export function sameRow<Props extends object>(before: Props, after: Props): boolean {
  const was = before as Record<string, unknown>;
  const is = after as Record<string, unknown>;
  return Object.keys({ ...was, ...is }).every((prop) => shallow(was[prop], is[prop]));
}
