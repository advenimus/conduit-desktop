import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { Children, isValidElement } from "react";
import { CodeBlock, IconButton } from "@conduit/design-system";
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

/** A fenced code block: its language and Copy on a row above the code, like the phone's code block. */
export default function CodeBlockCopy({ children, node: _node, ...rest }: ComponentPropsWithoutRef<"pre"> & { node?: unknown }) {
  const code = textOf(children).replace(/\n$/, "");
  return (
    <div data-cv-code-block="" className="my-3">
      <CodeBlock
        {...rest}
        header={languageOf(children) ?? "Code"}
        headerProps={{ "data-cv-code-header": "" }}
        actions={<IconButton icon="copy" label="Copy code" size="sm" onClick={() => void copyToClipboard(code, "Code copied", "Could not copy the code")} />}
      >
        {children}
      </CodeBlock>
    </div>
  );
}
