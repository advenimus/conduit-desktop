import { createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TextLink } from "../..";
import { ownFocusLook } from "../../test/focusRing";

afterEach(cleanup);

describe("TextLink", () => {
  it("is a button for a place in the app", () => {
    const ref = createRef<HTMLButtonElement>();
    const onClick = vi.fn();
    render(
      <TextLink ref={ref} data-cv-hook="x" className="ml-1" onClick={onClick}>
        Create account
      </TextLink>,
    );
    const link = screen.getByRole("button", { name: "Create account" });
    expect(link).toHaveAttribute("type", "button");
    expect(link).toHaveAttribute("data-cv-hook", "x");
    expect(link).toHaveClass("ml-1");
    expect(ref.current).toBe(link);
    fireEvent.click(link);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("is a real link for a page, which opens in the browser and learns nothing about the app", () => {
    const ref = createRef<HTMLAnchorElement>();
    render(<TextLink ref={ref} href="https://example.com/notes">Release notes</TextLink>);
    const link = screen.getByRole("link", { name: "Release notes" });
    expect(link).toHaveAttribute("href", "https://example.com/notes");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(ref.current).toBe(link);
  });

  it("is underlined at rest and takes its size and weight from the sentence, in both forms", () => {
    render(
      <>
        <TextLink onClick={() => {}}>Settings</TextLink>
        <TextLink href="https://example.com">Website</TextLink>
      </>,
    );
    for (const words of ["Settings", "Website"]) {
      const link = screen.getByText(words);
      expect(link).toHaveClass("underline", "text-link", "hover:text-link-hover");
      expect(link.className).not.toMatch(/(^| )(text-(body|meta)|font-|whitespace-nowrap)/);
      expect(ownFocusLook(link)).toBe("outside");
    }
  });
});
