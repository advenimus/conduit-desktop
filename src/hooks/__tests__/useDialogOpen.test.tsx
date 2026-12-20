import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { useDialogOpen } from "../useDialogOpen";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("useDialogOpen", () => {
  it("follows a dialog opening and closing anywhere in the page", async () => {
    const { result } = renderHook(() => useDialogOpen());
    expect(result.current).toBe(false);
    const dialog = document.createElement("div");
    dialog.setAttribute("data-dialog-content", "");
    act(() => void document.body.appendChild(dialog));
    await waitFor(() => expect(result.current).toBe(true));
    act(() => void dialog.remove());
    await waitFor(() => expect(result.current).toBe(false));
  });

  it("starts true when a dialog is already open", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("data-dialog-content", "");
    document.body.appendChild(dialog);
    expect(renderHook(() => useDialogOpen()).result.current).toBe(true);
  });
});
