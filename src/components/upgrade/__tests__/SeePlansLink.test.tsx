import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({ invoke }));
const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("../../common/Toast", () => ({ toast }));

import SeePlansLink from "../SeePlansLink";
import { openPlans, SEE_PLANS, seePlansToastAction } from "../../../lib/plans";

beforeEach(() => {
  invoke.mockReset();
  toast.error.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(cleanup);

describe("SeePlansLink", () => {
  it("is one quiet link-style button worded See plans", () => {
    render(<SeePlansLink />);
    const link = screen.getByRole("button", { name: "See plans" });
    expect(link.textContent).toBe(SEE_PLANS);
    expect(link.className).toContain("text-link");
    expect(link.hasAttribute("data-cv-see-plans")).toBe(true);
  });

  it("opens the plans page the app already uses", () => {
    invoke.mockResolvedValue(undefined);
    render(<SeePlansLink />);
    fireEvent.click(screen.getByRole("button", { name: "See plans" }));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("auth_open_pricing");
  });

  it("says so when the page cannot be opened", async () => {
    invoke.mockRejectedValue(new Error("no browser"));
    render(<SeePlansLink />);
    fireEvent.click(screen.getByRole("button", { name: "See plans" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not open the plans page"));
  });
});

describe("the toast action", () => {
  it("is labeled See plans and opens the same page", () => {
    invoke.mockResolvedValue(undefined);
    expect(seePlansToastAction.label).toBe("See plans");
    expect(seePlansToastAction.onClick).toBe(openPlans);
    seePlansToastAction.onClick();
    expect(invoke).toHaveBeenCalledWith("auth_open_pricing");
  });
});
