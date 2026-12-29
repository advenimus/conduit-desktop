import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { CodeBlock } from "../..";
import { ownFocusLook } from "../../test/focusRing";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("CodeBlock", () => {
  it("CodeBlock is selectable mono text in a well, with actions at the top right", () => {
    render(<CodeBlock actions={<button type="button">Copy</button>}>ssh-keygen -t ed25519</CodeBlock>);
    const pre = screen.getByText("ssh-keygen -t ed25519").closest("pre")!;
    expect(classes(pre)).toEqual(expect.arrayContaining(["font-mono", "bg-well", "allow-select", "overflow-x-auto", "pr-9"]));
    expect(screen.getByRole("button", { name: "Copy" }).parentElement?.className).toContain("absolute");
  });

  it("wraps when asked, and keeps the room at the end only for actions", () => {
    render(<CodeBlock wrap>SHA256:abc</CodeBlock>);
    const pre = screen.getByText("SHA256:abc").closest("pre")!;
    expect(classes(pre)).toEqual(expect.arrayContaining(["whitespace-pre-wrap", "wrap-anywhere", "pr-2.75"]));
    expect(classes(pre)).not.toContain("overflow-x-auto");
    expect(classes(pre)).not.toContain("break-all");
  });

  it("can take the focus ring, for a block that scrolls under the keyboard", () => {
    render(<CodeBlock>ls</CodeBlock>);
    expect(ownFocusLook(screen.getByText("ls").closest("pre")!)).toBe("inside");
  });

  it("the filled box behind the actions steps inside the ring while the block has the focus", () => {
    render(<CodeBlock actions={<button type="button">Copy</button>}>ls</CodeBlock>);
    expect(classes(screen.getByText("ls").closest("pre"))).toContain("peer");
    expect(classes(screen.getByRole("button", { name: "Copy" }).parentElement)).toEqual(
      expect.arrayContaining(["top-0", "right-0", "p-1", "peer-focus-visible:top-0.5", "peer-focus-visible:right-0.5", "peer-focus-visible:p-0.5"]),
    );
  });

  it.each([{ metaKey: true }, { ctrlKey: true }])("select all with the focus in it takes this block and nothing else (%o)", (keys) => {
    render(
      <>
        <CodeBlock wrap>ssh-ed25519 AAAA</CodeBlock>
        <CodeBlock wrap>PRIVATE KEY</CodeBlock>
      </>,
    );
    const block = screen.getByText("ssh-ed25519 AAAA").closest("pre")!;
    block.focus();
    expect(block).toHaveFocus();
    expect(fireEvent.keyDown(block, { key: "a", ...keys })).toBe(false);
    expect(window.getSelection()?.toString()).toBe("ssh-ed25519 AAAA");
  });
});
