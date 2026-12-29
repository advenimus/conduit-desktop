import { describe, it, expect } from "vitest";
import { strengthTone } from "../strengthTone";

describe("strengthTone", () => {
  it("maps each scorePassword color to a status tone, weakest to strongest", () => {
    const colors = ["red-500", "orange-500", "yellow-500", "green-500", "emerald-500"];
    expect(colors.map(strengthTone)).toEqual(["danger", "danger", "warning", "success", "success"]);
  });

  it("falls back to the weakest tone for an unknown color", () => {
    expect(strengthTone("purple-500")).toBe("danger");
  });
});
