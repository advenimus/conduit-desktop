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

/** A fenced code block with a Copy button in its corner. */
export default function CodeBlockCopy({ children, node: _node, ...rest }: ComponentPropsWithoutRef<"pre"> & { node?: unknown }) {
  const code = textOf(children).replace(/\n$/, "");
  return (
    <div data-cv-code-block="" className="group relative">
      <pre {...rest}>{children}</pre>
      <IconButton
        icon="copy"
        label="Copy code"
        size="sm"
        tone="inherit"
        className="absolute right-1.5 top-1.5 text-ink-faint hover:text-ink"
        onClick={() => void copyToClipboard(code, "Code copied", "Could not copy the code")}
      />
    </div>
  );
}
