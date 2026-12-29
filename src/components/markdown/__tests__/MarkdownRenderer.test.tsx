import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import MarkdownRenderer from "../MarkdownRenderer";

const FACTS = "Local admin: admin\nSSH key: deploy@web-01";

describe("MarkdownRenderer line breaks", () => {
  it("joins single newlines into one line by default, as Markdown does", () => {
    const { container } = render(<MarkdownRenderer content={FACTS} />);
    expect(container.querySelector("br")).toBeNull();
    expect(container.querySelector("p")?.textContent).toBe("Local admin: admin\nSSH key: deploy@web-01");
  });

  it("keeps each line on its own line with lineBreaks, and leaves code blocks and paragraphs alone", () => {
    const { container } = render(<MarkdownRenderer lineBreaks content={`${FACTS}\n\nNext paragraph\n\n\`\`\`\na\nb\n\`\`\``} />);
    const [facts, next] = [...container.querySelectorAll("p")];
    expect(facts.querySelectorAll("br")).toHaveLength(1);
    expect([...facts.childNodes].filter((n) => n.textContent?.trim() !== "" || n.nodeName === "BR").map((n) => (n.nodeName === "BR" ? "<br>" : n.textContent))).toEqual(["Local admin: admin", "<br>", "SSH key: deploy@web-01"]);
    expect(next.textContent).toBe("Next paragraph");
    expect(container.querySelector("pre br")).toBeNull();
  });
});

describe("MarkdownRenderer typed secrets", () => {
  const revealed = (container: HTMLElement) =>
    [...container.querySelectorAll("span.font-mono")].filter((s) => !s.className.includes("blur-sm")).map((s) => s.textContent);

  it("shows a secret revealed only while it is the secret the user revealed", () => {
    const { container, rerender } = render(<MarkdownRenderer content="Login: !!fake-secret-one!!" />);
    fireEvent.click(screen.getByTitle("Reveal secret"));
    expect(revealed(container)).toEqual(["fake-secret-one"]);

    rerender(<MarkdownRenderer content="Login: !!fake-secret-two!!" />);
    expect(revealed(container)).toEqual([]);
    expect(screen.queryByTitle("Copy secret")).toBeNull();
  });

  it("scrolls a wide table in its own box, so the text around it keeps its place", () => {
    const { container } = render(<MarkdownRenderer content={"Before\n\n| Host | Role |\n|---|---|\n| web-01 | The front end that every customer of the shop sees first |\n"} />);
    const box = container.querySelector("table")!.parentElement!;
    expect(box).toHaveAttribute("data-cv-table-scroll");
    expect(box).toHaveClass("overflow-x-auto");
    expect(box.textContent).not.toContain("Before");
    const [host, role] = container.querySelectorAll("td");
    expect(host).toHaveClass("whitespace-nowrap");
    expect(role).toHaveClass("min-w-40");
  });
});
