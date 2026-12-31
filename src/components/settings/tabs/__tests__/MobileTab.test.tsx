import jsqr from "jsqr";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../lib/electron", () => ({ invoke: vi.fn(async () => undefined) }));

import MobileTab from "../MobileTab";

// jsqr ships CommonJS with an ES default export, which can end up one level deeper.
const read = ((jsqr as unknown as { default?: typeof jsqr }).default ?? jsqr) as typeof jsqr;

const SIZE = 31;
const DOT = 4;

/** The code's dots, from the path's rows of "M x y h n m x 0 h n". */
function dots(path: string): boolean[][] {
  const rows = Array.from({ length: SIZE }, () => new Array<boolean>(SIZE).fill(false));
  for (const row of path.split("M").filter(Boolean)) {
    const [start, ...runs] = row.split("h");
    const [left, top] = start.split(" ").map(Number);
    let x = left;
    for (const run of runs) {
      const [dark, gap = "0"] = run.split("m");
      rows[Math.floor(top)].fill(true, x, x + Number(dark));
      x += Number(dark) + parseInt(gap, 10);
    }
  }
  return rows;
}

function scan(rows: boolean[][]): string | undefined {
  const side = SIZE * DOT;
  const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      if (rows[Math.floor(y / DOT)][Math.floor(x / DOT)]) pixels.fill(0, (y * side + x) * 4, (y * side + x) * 4 + 3);
    }
  }
  return read(pixels, side, side)?.data;
}

afterEach(cleanup);

describe("Settings > Phone: the App Store code", () => {
  const drawn = () => {
    render(<MobileTab />);
    return dots(screen.getByLabelText(/QR code to download Conduit/).querySelector("path[stroke]")!.getAttribute("d")!);
  };

  it("opens Conduit's page in the App Store", () => {
    expect(scan(drawn())).toBe("https://apps.apple.com/app/id6760924705");
  });

  it("has three whole corner squares, and a free edge all around", () => {
    const rows = drawn();
    const corner = (left: number, top: number) => rows.slice(top, top + 7).map((row) => row.slice(left, left + 7));
    const square = corner(1, 1);
    expect(square.map((row) => row.filter(Boolean).length)).toEqual([7, 2, 5, 5, 5, 2, 7]);
    expect(corner(23, 1)).toEqual(square);
    expect(corner(1, 23)).toEqual(square);
    const edge = [...rows[0], ...rows[SIZE - 1], ...rows.map((row) => row[0]), ...rows.map((row) => row[SIZE - 1])];
    expect(edge.some(Boolean)).toBe(false);
  });
});
