import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { Children, isValidElement } from "react";
import { IconButton } from "../ui";
import { copyToClipboard } from "./copyToClipboard";

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return Children.toArray(node.props.children).map(textOf).join("");
  return "";
}

function languageOf(node: ReactNode): string | null {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<{ className?: unknown }>(child)) continue;
    const match = typeof child.props.className === "string" ? /(?:^|\s)language-(\S+)/.exec(child.props.className) : null;
    if (match) return match[1];
  }
  return null;
}

/**
 * A fenced code block under a header row: its language on the left, Copy on the right, so the
 * button never sits over the code. It draws its own frame (`not-prose`), as the phone's code block does.
 */
export default function CodeBlockCopy({ children, node: _node, className, ...rest }: ComponentPropsWithoutRef<"pre"> & { node?: unknown }) {
  const code = textOf(children).replace(/\n$/, "");
  return (
    <div data-cv-code-block="" className="not-prose my-[1.25em] overflow-hidden rounded-md border border-card-border bg-code">
      <div data-cv-code-header="" className="flex items-center justify-between gap-2 border-b border-card-border py-0.5 pl-3 pr-1.5">
        <span className="truncate text-label text-ink-muted">{languageOf(children) ?? "Code"}</span>
        <IconButton
          icon="copy"
          label="Copy code"
          size="sm"
          tone="inherit"
          className="shrink-0 text-ink-faint hover:text-ink"
          onClick={() => void copyToClipboard(code, "Code copied", "Could not copy the code")}
        />
      </div>
      <pre {...rest} className={`overflow-x-auto px-3 py-2 font-mono text-[0.857em] leading-[1.67] text-ink ${className ?? ""}`}>{children}</pre>
    </div>
  );
}
