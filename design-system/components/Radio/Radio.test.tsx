import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Radio, RadioGroup } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

describe("Radio and RadioGroup", () => {
  it("renders label > input[type=radio] whose label text is exactly the option text", () => {
    const onChange = vi.fn();
    render(
      <RadioGroup aria-label="When both devices changed an entry" value="custom" onChange={onChange}>
        <Radio value="custom">Keep both (recommended)</Radio>
        <Radio value="native">Use this device's version</Radio>
      </RadioGroup>,
    );
    expect(screen.getByRole("radiogroup", { name: "When both devices changed an entry" })).toBeInTheDocument();
    const labels = [...document.querySelectorAll("label")];
    expect(labels.map((l) => (l.textContent ?? "").trim())).toEqual(["Keep both (recommended)", "Use this device's version"]);
    const radios = labels.map((l) => l.querySelector("input[type=radio]") as HTMLInputElement);
    expect(radios[0].checked).toBe(true);
    expect(radios[0].name).toBeTruthy();
    expect(radios[1].name).toBe(radios[0].name);
    radios[1].click();
    expect(onChange).toHaveBeenCalledWith("native");
  });
});

describe("Radio states", () => {
  it("fills the chosen circle and puts a dot in it", () => {
    render(
      <RadioGroup aria-label="Style" value="a" onChange={() => {}}>
        <Radio value="a">Custom</Radio>
        <Radio value="b" disabled>Native</Radio>
      </RadioGroup>,
    );
    const [chosen, other] = screen.getAllByRole("radio");
    expect(chosen.className).toContain("bg-btn-primary");
    expect(other.className).not.toContain("bg-btn-primary");
    expect(chosen.nextElementSibling?.getAttribute("class")).toContain("peer-checked:block");
    expect(other).toBeDisabled();
    expect(other.closest("label")?.className).toContain("opacity-50");
    expect(chosen.className).toContain("enabled:active:bg-btn-primary-edge");
    expect(other.className).toContain("enabled:active:bg-selected");
  });

  it("keeps the circle level with the first line of a long answer", () => {
    render(<Radio value="a">Keep both, and mark the older one as a copy</Radio>);
    const label = screen.getByRole("radio").closest("label")!;
    expect(label.className.split(" ")).toContain("items-start");
    expect(label.firstElementChild?.className.split(" ")).toContain("h-5");
  });
});

describe("Radio words", () => {
  it("a long answer does not end in one lonely word", () => {
    render(<Radio value="a">Keep the version from this computer</Radio>);
    expect(screen.getByText("Keep the version from this computer")).toHaveClass("text-pretty");
  });
});

describe("Radio focus ring", () => {
  it("gets the 2px outside ring", () => {
    render(
      <RadioGroup aria-label="Style" value="a" onChange={() => {}}>
        <Radio value="a">Custom</Radio>
      </RadioGroup>,
    );
    expect(ownFocusLook(screen.getByRole("radio"))).toBe("outside");
    expect(pageFocusLook(screen.getByRole("radio"))).toBe("outside");
  });
});
