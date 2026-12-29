import { describe, expect, it } from "vitest";
import { endSlide, platePlace, slideFrom, slidePlate } from "../tabSlide";

function tabAt(left: number, width: number): HTMLElement {
  const tab = document.createElement("div");
  const plate = document.createElement("span");
  plate.className = "cv-tab-fill";
  plate.getBoundingClientRect = () => ({ left, width }) as DOMRect;
  tab.append(plate);
  return tab;
}

describe("the way of the plate from one tab to another", () => {
  it("starts where the last plate stood, as wide as that one", () => {
    expect(slideFrom({ left: 10, width: 80 }, { left: 210, width: 160 })).toEqual({ x: -200, scale: 0.5 });
  });

  it("is none when nothing moves, or when a row is not on the screen", () => {
    expect(slideFrom({ left: 10, width: 80 }, { left: 10, width: 80 })).toBeNull();
    expect(slideFrom({ left: 0, width: 0 }, { left: 210, width: 160 })).toBeNull();
    expect(slideFrom({ left: 10, width: 80 }, { left: 0, width: 0 })).toBeNull();
  });

  it("is handed to the stylesheet on the tab that opens, and taken off again at the end", () => {
    const tab = tabAt(210, 160);
    slidePlate(tab, { left: 10, width: 80 });
    const plate = tab.firstElementChild as HTMLElement;
    expect(tab.hasAttribute("data-cv-tab-slide")).toBe(true);
    expect(plate.style.getPropertyValue("--cv-slide-x")).toBe("-200px");
    expect(plate.style.getPropertyValue("--cv-slide-scale")).toBe("0.5");
    endSlide(tab);
    expect(tab.hasAttribute("data-cv-tab-slide")).toBe(false);
  });

  it("reads the plate and not the tab, so a slide cut short goes on from where it is", () => {
    expect(platePlace(tabAt(42, 90))).toEqual({ left: 42, width: 90 });
    expect(platePlace(document.createElement("div"))).toBeNull();
  });
});
