import { visit, SKIP } from "unist-util-visit";
import type { Plugin } from "unified";
import type { Break, Parent, Text } from "mdast";

/** Turns each single line break inside a paragraph into a <br>, as remark-breaks does, for line-per-fact articles. */
const remarkLineBreaks: Plugin = () => {
  return (tree) => {
    visit(tree, "text", (node: Text, index: number | undefined, parent: Parent | undefined) => {
      if (index === undefined || !parent || !/\r?\n/.test(node.value)) return;
      const parts = node.value.split(/\r?\n/);
      const nodes: (Text | Break)[] = parts.flatMap((value, i) => {
        const text: Text[] = value ? [{ type: "text", value }] : [];
        return i === 0 ? text : [{ type: "break" } as Break, ...text];
      });
      parent.children.splice(index, 1, ...(nodes as Parent["children"]));
      return [SKIP, index + nodes.length];
    });
  };
};

export default remarkLineBreaks;
