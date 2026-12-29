import type { ComponentPropsWithoutRef } from "react";
import { cx } from "@conduit/design-system";

/** A cell this short, such as a server's name or "96 days", is read as one word. */
const SHORT_CELL = 24;

interface Written {
  value?: string;
  children?: readonly Written[];
}

const textOf = (node: Written): string => (node.value ?? "") + (node.children ?? []).map(textOf).join("");

/** As in a chat's answers: a short cell stays on one line, a long one keeps room for a few words, and numbers line up. */
function cellLook(node: unknown): string {
  const text = textOf((node ?? {}) as Written).trim();
  return cx(text.length <= SHORT_CELL ? "whitespace-nowrap" : "min-w-40", /^\W*\d/.test(text) && "tabular-nums");
}

export function MarkdownHeadCell({ node, ...rest }: ComponentPropsWithoutRef<"th"> & { node?: unknown }) {
  return <th {...rest} className={cellLook(node)} />;
}

export function MarkdownCell({ node, ...rest }: ComponentPropsWithoutRef<"td"> & { node?: unknown }) {
  return <td {...rest} className={cellLook(node)} />;
}

/** A wide table scrolls sideways in its own box and leaves the text around it where it is. */
export function MarkdownTable({ node: _node, ...rest }: ComponentPropsWithoutRef<"table"> & { node?: unknown }) {
  return (
    <div data-cv-table-scroll="" className="my-3 overflow-x-auto">
      <table {...rest} className="wrap-normal" />
    </div>
  );
}
