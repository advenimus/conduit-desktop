import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { Children, isValidElement } from "react";
import { IconButton } from "@conduit/design-system";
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
 * A fenced code block: its language and Copy on a row above the code, so the button never sits over
 * it, in one recessed well like the phone's code block. `not-prose` keeps the prose styles out.
 */
export default function CodeBlockCopy({ children, node: _node, className, ...rest }: ComponentPropsWithoutRef<"pre"> & { node?: unknown }) {
  const code = textOf(children).replace(/\n$/, "");
  return (
    <div data-cv-code-block="" className="not-prose my-3 overflow-hidden rounded-md bg-well">
      <div data-cv-code-header="" className="flex h-7 items-center justify-between gap-2 pl-3 pr-1">
        <span className="truncate text-meta text-ink-muted">{languageOf(children) ?? "Code"}</span>
        <IconButton
          icon="copy"
          label="Copy code"
          size="sm"
          className="shrink-0"
          onClick={() => void copyToClipboard(code, "Code copied", "Could not copy the code")}
        />
      </div>
      <pre {...rest} className={`allow-select overflow-x-auto px-3 pb-3 font-mono text-meta text-ink ${className ?? ""}`}>{children}</pre>
    </div>
  );
}
