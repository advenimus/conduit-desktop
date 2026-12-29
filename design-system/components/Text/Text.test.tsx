import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { FIELD_LABEL_CLASS, FieldLabel, HINT_CLASS, Hint, InlineCode } from "../..";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("Text", () => {
  it("FieldLabel, Hint and InlineCode carry the one definition of their look", () => {
    render(
      <>
        <FieldLabel htmlFor="f">Backup folder</FieldLabel>
        <input id="f" />
        <Hint>Older backups are removed.</Hint>
        <p>
          Run <InlineCode>ls</InlineCode>
        </p>
      </>,
    );
    expect(screen.getByLabelText("Backup folder")).toBeInTheDocument();
    expect(classes(screen.getByText("Backup folder"))).toEqual(expect.arrayContaining(FIELD_LABEL_CLASS.split(" ")));
    expect(classes(screen.getByText("Older backups are removed."))).toEqual(expect.arrayContaining(HINT_CLASS.split(" ")));
    const code = screen.getByText("ls");
    expect(code.tagName).toBe("CODE");
    expect(classes(code)).toEqual(expect.arrayContaining(["font-mono", "bg-well", "allow-select"]));
  });

  it("InlineCode is as big as the words around it, or 12px when asked", () => {
    render(
      <p>
        <InlineCode>inherits</InlineCode> <InlineCode size="meta">smaller</InlineCode>
      </p>,
    );
    expect(classes(screen.getByText("inherits"))).not.toContain("text-meta");
    expect(classes(screen.getByText("smaller"))).toContain("text-meta");
    expect(screen.getByText("smaller")).not.toHaveAttribute("size");
  });
});
