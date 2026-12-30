/** The files of a new part: small, working, and in the shape every other part has. */

/** "SessionPicker" becomes "Session picker" and "SSHKeyList" becomes "SSH key list", as words on a page. */
export const wordsOf = (name) => {
  const words = name
    .replace(/([a-z\d])([A-Z])|([A-Z])(?=[A-Z][a-z])/g, (_, end, start, last) => (last ? `${last} ` : `${end} ${start}`))
    .replace(/\b[A-Z][a-z\d]+|\b[A-Z]\b/g, (word) => word.toLowerCase());
  return words[0].toUpperCase() + words.slice(1);
};

const part = (name) => `import type { ComponentPropsWithRef } from "react";
import { cx } from "../shared/cx";
import { IconSlot, type IconSource } from "../shared/IconSlot";
import { SHEET } from "../shared/surfaces";

export interface ${name}Props extends ComponentPropsWithRef<"div"> {
  /** A 16px drawing in front of the words. */
  icon?: IconSource;
}

/** A sheet with a drawing and words. className places it and never changes how it looks. */
export function ${name}({ icon, className, children, ...rest }: ${name}Props) {
  return (
    <div className={cx(SHEET, "flex min-w-0 items-start gap-2 rounded-lg py-2 pr-3 text-body text-ink", icon ? "pl-2.5" : "pl-3", className)} {...rest}>
      {icon && (
        <span className="flex h-5 shrink-0 items-center text-ink-muted">
          <IconSlot icon={icon} />
        </span>
      )}
      <div className="min-w-0 wrap-anywhere">{children}</div>
    </div>
  );
}
`;

const show = (name, group) => `import { Column, Row, type Show } from "../../catalogue/show";
import { ${name} } from "./${name}";

function States() {
  return (
    <Row className="items-start">
      <${name}>web-01</${name}>
      <${name} icon="server">web-01</${name}>
    </Row>
  );
}

function LongWords() {
  return (
    <Column className="max-w-72">
      <${name} icon="server">The server in the old warehouse building, behind the second firewall</${name}>
    </Column>
  );
}

const show: Show = {
  group: "${group}",
  summary: "${wordsOf(name)}: a sheet with a drawing and words.",
  examples: [
    { title: "States", on: ["sheet", "canvas"], render: States },
    { title: "Long words", on: "canvas", render: LongWords },
  ],
};

export default show;
`;

const notes = (name) => `# ${name}

A sheet with a drawing and words.

## When to use it

- For one short thing that stands on its own, on a page or in a side pane.

## When not to

- A titled group of rows, or one question: \`TrayCard\`.
- Something to press: \`Button\`, \`ListRow\` or \`ChoiceCard\`.

## Good to know

- \`icon\` is the name of a drawing, such as "server". It is 16px and quiet.
- Long words wrap, and the drawing stays on the first line.
- \`className\` places it (\`mt-3\`, \`w-72\`). It never changes how it looks.

\`\`\`tsx
<${name} icon="server">web-01</${name}>
\`\`\`
`;

const test = (name) => `import { createRef } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ${name} } from "../..";

afterEach(cleanup);

describe("${name}", () => {
  it("shows its words and forwards ref, data-* and className", () => {
    const ref = createRef<HTMLDivElement>();
    render(
      <${name} ref={ref} data-cv-hook="x" className="mt-3">
        web-01
      </${name}>,
    );
    expect(screen.getByText("web-01")).toBeVisible();
    expect(ref.current).toHaveAttribute("data-cv-hook", "x");
    expect(ref.current).toHaveClass("mt-3");
  });

  it("draws an icon only when it is given one", () => {
    const { container, rerender } = render(<${name}>web-01</${name}>);
    expect(container.querySelector("svg")).toBeNull();
    rerender(<${name} icon="server">web-01</${name}>);
    expect(container.querySelector("svg")).toHaveAttribute("width", "16");
  });
});
`;

/** The page and the notes nobody touched since design:new wrote them, once the part itself is another one. */
export function leftFromStart(name, written) {
  if (written(`${name}.tsx`) === part(name)) return [];
  const group = /group: "([^"]*)"/.exec(written(`${name}.show.tsx`))?.[1];
  return [
    [`${name}.show.tsx`, show(name, group)],
    [`${name}.md`, notes(name)],
  ].flatMap(([file, start]) => (written(file) === start ? [file] : []));
}

export const starterFiles = (name, group) => ({
  [`${name}.tsx`]: part(name),
  [`${name}.show.tsx`]: show(name, group),
  [`${name}.md`]: notes(name),
  [`${name}.test.tsx`]: test(name),
});
