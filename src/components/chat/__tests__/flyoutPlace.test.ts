import { describe, expect, it } from "vitest";
import { flyoutPlace } from "../flyoutPlace";

const view = { width: 1024, height: 700 };
const size = { width: 240, height: 300 };

describe("where a side menu of the model menu goes", () => {
  it("opens on the right, level with its row, when it fits there", () => {
    expect(flyoutPlace({ left: 320, right: 610 }, 500, { width: 240, height: 100 }, view)).toEqual({ left: 614, top: 496 });
  });

  it("opens on the left when the right has no room", () => {
    expect(flyoutPlace({ left: 600, right: 890 }, 300, size, view)).toEqual({ left: 356, top: 296 });
  });

  it("stays on the side with more room when neither fits, inside the window", () => {
    expect(flyoutPlace({ left: 100, right: 900 }, 300, size, view)).toEqual({ left: 776, top: 296 });
    expect(flyoutPlace({ left: 200, right: 950 }, 300, size, view)).toEqual({ left: 8, top: 296 });
  });

  it("moves up to stay above the bottom of the window, and never above its top", () => {
    expect(flyoutPlace({ left: 320, right: 610 }, 640, size, view)).toEqual({ left: 614, top: 392 });
    expect(flyoutPlace({ left: 320, right: 610 }, 100, { width: 240, height: 900 }, view)).toEqual({ left: 614, top: 8 });
  });
});
