import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { StatusDot, StatusText } from "../..";
import { CircleXIcon } from "../../icons";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("StatusDot and StatusText", () => {
  it("draws the 8px dot in the state color; only connecting moves, and a dropped connection is a circle with an x", () => {
    const { container } = render(
      <>
        <StatusDot state="connected" />
        <StatusDot state="connecting" />
        <StatusDot state="disconnected" />
        <StatusDot state="idle" />
      </>,
    );
    const dots = [...container.querySelectorAll("[data-cv-state]")];
    expect(dots.map((d) => d.getAttribute("data-cv-state"))).toEqual(["connected", "connecting", "disconnected", "idle"]);
    expect(dots.map((d) => d.className.includes("animate-pulse"))).toEqual([false, true, false, false]);
    expect(dots[0].className).toContain("text-(--c-state-connected)");
    expect(dots[2].className).toContain("text-(--c-state-error)");
    for (const dot of dots) expect(dot.querySelector("svg")?.getAttribute("width")).toBe("12");
    const failed = render(<CircleXIcon size={12} />).container;
    expect(dots[2].innerHTML).toBe(failed.innerHTML);
  });

  it("keeps a fixed box in every state, so a column that stretches its children cannot turn the ring into a bar", () => {
    for (const state of ["connected", "connecting", "disconnected", "idle"] as const) {
      const { container } = render(<StatusDot state={state} />);
      expect(container.firstElementChild).toHaveClass("size-3", "shrink-0");
    }
  });

  it("only an open connection has the soft ring, which is drawn around the dot and takes no room", () => {
    const { container } = render(
      <>
        <StatusDot state="connected" />
        <StatusDot state="connecting" />
        <StatusDot state="disconnected" />
        <StatusDot state="idle" />
      </>,
    );
    const ringed = [...container.querySelectorAll("[data-cv-state]")].map((dot) => dot.classList.contains("before:absolute"));
    expect(ringed).toEqual([true, false, false, false]);
  });

  it("StatusText is a dot or a 16px icon, then one word, in the tone color", () => {
    const { container } = render(
      <>
        <StatusText dot="connected">Connected</StatusText>
        <StatusText tone="warning" icon="alertTriangle">
          Needs you
        </StatusText>
      </>,
    );
    expect(screen.getByText("Connected").querySelector("[data-cv-state=connected]")).not.toBeNull();
    const warn = screen.getByText("Needs you");
    expect(classes(warn)).toEqual(expect.arrayContaining(["text-warning", "text-meta"]));
    expect(warn.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(container.querySelectorAll("svg")).toHaveLength(2);
  });

  it("StatusText spinner is a turning 16px loader that stops for reduced motion", () => {
    render(<StatusText spinner>Running</StatusText>);
    const svg = screen.getByText("Running").querySelector("svg")!;
    expect(svg.getAttribute("width")).toBe("16");
    const turning = svg.closest(".animate-spin");
    expect(turning).toBeInstanceOf(HTMLElement);
    expect(turning).toHaveClass("motion-reduce:animate-none");
  });
});
