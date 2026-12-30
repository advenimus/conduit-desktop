/** A reply that still arrives: only its last piece is formatted again, and it looks as if formatted whole. */
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const formatted = vi.hoisted(() => ({ texts: [] as string[] }));
// Notes each text that is formatted: react-markdown parses its text on every render.
vi.mock("react-markdown", async (importOriginal) => {
  const { default: Markdown } = await importOriginal<typeof import("react-markdown")>();
  return {
    default: (props: Parameters<typeof Markdown>[0]) => {
      formatted.texts.push(props.children ?? "");
      return <Markdown {...props} />;
    },
  };
});

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import CodeBlockCopy from "../../../chat/CodeBlockCopy";
import MarkdownImage from "../../../markdown/MarkdownImage";
import TextBlock from "../TextBlock";

const GFM = [remarkGfm];
const LOOKS = { img: MarkdownImage, pre: CodeBlockCopy };

/** The text formatted in one go, straight by the library. */
function formattedWhole(text: string): string {
  const { container, unmount } = render(<ReactMarkdown remarkPlugins={GFM} components={LOOKS}>{text}</ReactMarkdown>);
  const html = container.innerHTML;
  unmount();
  return html;
}

/** What the reply shows, without the scroll box and the looks it gives a table. */
function shown(container: HTMLElement): string {
  const copy = container.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("[data-cv-table-scroll]").forEach((box) => {
    const table = box.querySelector("table") as HTMLTableElement;
    [table, ...table.querySelectorAll("th, td")].forEach((part) => part.removeAttribute("class"));
    box.replaceWith(table);
  });
  return copy.querySelector(".cv-prose")?.innerHTML ?? "";
}

const RANDOM_TEXTS = 200;
const LINES = [
  "a b", "**c** `d`", "e **f", "# g", "#", "===", "---", "- h", "- [ ] i", "1. j", "3) k", "  l", "    m", "\tn", "> o", ">", "> - p",
  "```", "```sh", "````", "~~~", "  ```", "   ~~~", "- ```", "> ```", "``` q`", "| r | s |", "|---|---|", "t [u] v[^w]", "[x](y)", "[z",
  "<b>", "<details>", "<!-- c", "-->", "<https://d.e>",
];
// Rare: each makes the rest of its text one piece.
const DEFINITIONS = ["[u]: /f", "> [u]: /g", "[^w]: h", "- [u]:"];
const BREAKS = ["\n", "\n\n", "\n\n", "\n\n\n", "\n \n"];

/** Whole numbers below the given one, the same ones on every run. */
function picker(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >>> 8) % below;
  };
}

/** Up to 14 lines of Markdown, cut off anywhere. */
function randomText(pick: (below: number) => number): string {
  const line = () => (pick(40) === 0 ? DEFINITIONS[pick(DEFINITIONS.length)] : LINES[pick(3) === 0 ? 0 : pick(LINES.length)]);
  const text = Array.from({ length: 2 + pick(13) }, () => line() + BREAKS[pick(BREAKS.length)]).join("");
  return text.slice(0, text.length - pick(5));
}

beforeEach(() => {
  formatted.texts = [];
});

describe("a reply that still arrives", () => {
  it.each([["a paragraph", "I will clean"], ["a heading", "## Cleaning"]])("formats only its last piece when words arrive: %s", (_, last) => {
    const start = `The server is up.\n\nIts disk is **almost** full.\n\n${last}`;
    const { rerender } = render(<TextBlock content={start} />);
    formatted.texts = [];
    rerender(<TextBlock content={`${start} the logs`} />);
    expect(screen.getByText(/the logs$/)).toBeInTheDocument();
    expect(formatted.texts).toEqual([`${last} the logs`]);
  });

  it("keeps what was shown as words arrive: its elements, a selection and the focus on Copy", () => {
    const start = "Run:\n\n```sh\nuptime\n```\n\nIt shows the load";
    const rest = " now.\n\nThen **clean** up:\n\n- logs\n\n```html\n<b>\n\n[key: string]: c\n```\n\n## Done\n\n[Docs](/a) help.\n\nAll is well.";
    const { rerender } = render(<TextBlock content={start} />);
    const paragraph = screen.getByText("It shows the load");
    const copy = screen.getByRole("button", { name: "Copy code" });
    copy.focus();
    const code = screen.getByText("uptime");
    getSelection()?.selectAllChildren(code);

    for (let length = 1; length <= rest.length; length++) rerender(<TextBlock content={start + rest.slice(0, length)} />);

    expect(screen.getByText("All is well.")).toBeInTheDocument();
    expect(screen.getByText("It shows the load now.")).toBe(paragraph);
    expect(copy).toHaveFocus();
    expect(getSelection()?.toString()).toBe("uptime\n");
  });

  it.each([
    ["a code block with blank lines", "Run:\n\n```sh\nuptime\n\ndf -h\n\n# free\n```\n\nThen look."],
    ["a longer code block around a shorter one", "````md\na\n\n```\nb\n```\n\nc\n````\n\nd"],
    ["three marks with a mark after them, which open nothing", "a\n\n```b` c\n\n```\n\nd\n\ne\n```"],
    ["code marks closed by the other kind", "~~~\na\n```\n\nb\n~~~ c\n\nd\n~~~\n\ne"],
    ["a code block in a list, closed only by the text after it", "- a\n\n  ```\n  b\n\nc\n\nd\n\n```\n\ne"],
    ["an indented code block outside a list", "a\n\n  ```\n  b\n\nc\n  ```\n\nd"],
    ["a link whose address comes later", "See [docs] first.\n\nThen go.\n\n[docs]: /a"],
    ["a link address in a quote", "See [docs].\n\nThen\n\n> [docs]: /a"],
    ["a link address in a list", "See [docs].\n\nThen\n\n1. - [docs]: /a"],
    ["a link name over two lines", "See [the docs].\n\nThen\n\n[the\ndocs]: /a"],
    ["a link name with an escaped bracket", "See [a\\]b].\n\nThen\n\n[a\\]b]: /a"],
    ["a footnote", "One[^1] two.\n\nThree.\n\n[^1]: The note\n\nFour"],
    ["an HTML comment with a blank line", "a\n\n<!-- b\n\nc\n\nd -->\n\ne"],
    ["an indented HTML comment", "a\n\n  <!-- b\n\nc\n\nd -->\n\ne"],
    ["a line that only looks blank", "a\n\u00a0\nb\n\nc"],
    ["Windows line ends", "a\r\n\r\nb\r\n```\r\nc\r\n\r\nd\r\n```\r\ne"],
    ["blank lines first", "\n\n  \na\n\nb"],
    ["a first line that is indented", "   a\n   b\n\nc\n\nd"],
    ["a first line indented enough to be code", "    a\n\n    b\n\nc\n\nd"],
    ["tight lists", "Do:\n\n- a\n- b\n  - c\n\nThen:\n\n1. d\n2. e\n\nEnd"],
    ["loose lists", "Do:\n\n- a\n\n- b\n\n  more b\n\nThen:\n\n3. d\n\n4. e\n\nEnd"],
    ["a list that goes on after a blank line, and after text", "- a\n- b\n\n- c\n\nText\n\n- d\n\n\n- e"],
    ["a task list", "Todo\n\n- [ ] a\n- [x] b\n\nDone"],
    ["tables", "Disks:\n\n| a | b |\n|---|:-:|\n| 1 | `x` |\n| 2 |\n\nc | d\n--|--\n3 | 4\nafter\n\nEnd"],
    ["headings by a line under them", "Top\n===\n\nIn\nit\n---\n\nText\n\n---\n\nEnd\n\n==="],
    ["headings by marks", "# A\n\n## B\n### C\n\n#d\n\n####### e\n\nf"],
    ["quotes that go on", "Said:\n\n> a\nb\n>\n> c\n\n> d\n\nText\n> e\n>\n\nf"],
    ["a code block in a quote", "> ```\n> a\n\nb\n\n> ```\n\nc"],
    ["details", "a\n\nb\n\n<details>\n<summary>S</summary>\n\nc\n\n```\nd\n\ne\n```\n\n</details>\n\nf"],
    ["HTML and typed keys inside a code block", "a\n\n```ts\n<b>\n\n[key: string]: c\n[d]: e\n```\n\nf\n\ng"],
    ["marks left open at the end of a paragraph", "a **b\n\nc `d\n\ne ~~f\n\ng [h](i\n\nj** k` l~~"],
    ["a picture and bare addresses", "a ![b](https://c.d/e)\n\nhttps://c.d and www.f.g.\n\nh@i.j"],
    ["steps with code in them", "1. a:\n   ```sh\n   b\n\n   c\n   ```\n2. d\n\ne\n\nf"],
    ["a bare carriage return", "a\n\n```\rb\n\nc\n```\n\nd"],
  ])("looks the same as formatted whole at every length: %s", (_, text) => {
    const { container, rerender } = render(<TextBlock content="" />);
    for (let length = 1; length <= text.length; length++) {
      const soFar = text.slice(0, length);
      rerender(<TextBlock content={soFar} />);
      expect(shown(container), JSON.stringify(soFar)).toBe(formattedWhole(soFar));
    }
  });

  it("looks the same as formatted whole for texts put together at random", () => {
    const pick = picker(20261221);
    for (let i = 0; i < RANDOM_TEXTS; i++) {
      const text = randomText(pick);
      const { container, unmount } = render(<TextBlock content={text} />);
      expect(shown(container), JSON.stringify(text)).toBe(formattedWhole(text));
      unmount();
    }
  });
});
