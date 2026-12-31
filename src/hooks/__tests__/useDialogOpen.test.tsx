import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Dialog } from "@conduit/design-system";
import { useDialogOpen } from "../useDialogOpen";

afterEach(cleanup);

function Watcher() {
  return <output>{useDialogOpen() ? "open" : "closed"}</output>;
}

const page = (open: boolean, watching = true) => (
  <>
    {watching && <Watcher />}
    <Dialog open={open} onClose={() => {}} title="Settings" />
  </>
);

describe("useDialogOpen", () => {
  it("follows a dialog opening and closing anywhere in the page", () => {
    const { rerender } = render(page(false));
    expect(screen.getByRole("status")).toHaveTextContent("closed");
    rerender(page(true));
    expect(screen.getByRole("status")).toHaveTextContent("open");
    rerender(page(false));
    expect(screen.getByRole("status")).toHaveTextContent("closed");
  });

  it("starts true when a dialog is already open", () => {
    const { rerender } = render(page(true, false));
    rerender(page(true));
    expect(screen.getByRole("status")).toHaveTextContent("open");
  });
});
