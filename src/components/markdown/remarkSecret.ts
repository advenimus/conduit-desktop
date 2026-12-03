import { visit, SKIP } from "unist-util-visit";
import type { Plugin } from "unified";
import type { Text, Parent } from "mdast";

/** A !!secret!! the user is typing, or a [SECRET_n] token the main process left for a plain-text secret it keeps. */
const SECRET_RE = /!!(.+?)!!|\[SECRET_(\d+)\]/g;

type SecretNode = { type: string; data: Record<string, unknown>; children: Text[] };

function secretNode(typed: string | undefined, token: string): SecretNode {
  if (typed !== undefined) {
    return {
      type: "secret",
      data: { hName: "span", hProperties: { className: "conduit-secret", "data-secret": typed } },
      children: [{ type: "text", value: typed } as Text],
    };
  }
  return {
    type: "secret",
    data: { hName: "span", hProperties: { className: "conduit-secret-token", "data-secret-token": token } },
    children: [],
  };
}

const remarkSecret: Plugin = () => {
  return (tree) => {
    visit(tree, "text", (node: Text, index: number | undefined, parent: Parent | undefined) => {
      if (index === undefined || !parent) return;

      const value = node.value;
      SECRET_RE.lastIndex = 0;

      const nodes: (Text | SecretNode)[] = [];
      let lastEnd = 0;
      let match: RegExpExecArray | null;
      while ((match = SECRET_RE.exec(value)) !== null) {
        if (match.index > lastEnd) nodes.push({ type: "text", value: value.slice(lastEnd, match.index) } as Text);
        nodes.push(secretNode(match[1], match[0]));
        lastEnd = match.index + match[0].length;
      }
      if (nodes.length === 0) return;

      if (lastEnd < value.length) {
        nodes.push({ type: "text", value: value.slice(lastEnd) } as Text);
      }

      parent.children.splice(index, 1, ...(nodes as unknown as Text[]));
      return [SKIP, index + nodes.length] as const;
    });
  };
};

export default remarkSecret;
