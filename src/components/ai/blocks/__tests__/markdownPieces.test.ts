import { describe, expect, it } from "vitest";
import { markdownPieces } from "../markdownPieces";

describe("cutting Markdown into pieces", () => {
  it("cuts again after a code block has closed", () => {
    expect(markdownPieces("a\n\n```\nx\n\ny\n```\n\nb")).toEqual(["a\n\n```\nx\n\ny\n```\n", "b"]);
  });

  it("takes a fence of tildes with a backtick after it for the start of code", () => {
    const text = "~~~ a`b\n\nx\n~~~";
    expect(markdownPieces(text)).toEqual([text]);
  });

  it("still cuts what comes before an indented fence", () => {
    expect(markdownPieces("a\n\nb\n\n- c\n\n  ```\n  d")).toEqual(["a\n", "b\n\n- c\n\n  ```\n  d"]);
  });
});
