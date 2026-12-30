/** A login keeps the drawing and color a person gave it, in the picker as in the sidebar. */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, within } from "@testing-library/react";
import CredentialPickerApp from "../CredentialPickerApp";
import EntryTypeChip from "../../entries/EntryTypeChip";
import { META, dto, stubElectron, stubScrollIntoView } from "./fixtures";

stubScrollIntoView();

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

interface Look {
  readonly icon?: string | null;
  readonly color?: string | null;
  readonly credential_type?: string | null;
}

async function mount(look: Look) {
  const listed = { ...META[0], ...look };
  stubElectron(async (channel) => {
    if (channel === "open_vaults_list") return { vaults: [{ id: "lin-A", kind: "personal", name: null, teamId: null, lockReason: null, displayName: "Home" }], activeId: "lin-A" };
    if (channel === "credential_list") return [listed];
    if (channel === "credential_get") return dto({ credential_type: listed.credential_type });
    return null;
  });
  render(<CredentialPickerApp />);
  await act(async () => {});
}

/** The chip the sidebar draws for a login saved this way. */
function sidebarChip({ icon = null, color = null, credential_type = null }: Look): string {
  const view = render(<EntryTypeChip entry={{ entry_type: "credential", credential_type, icon, color }} />);
  const html = view.container.innerHTML;
  view.unmount();
  return html;
}

const rowChip = () => screen.getByRole("button", { name: /Domain Admin/ }).querySelector("svg")!.closest("span[aria-hidden]")!.outerHTML;
const titleChip = () => screen.getByRole("button", { name: "Back" }).parentElement!.querySelector(":scope > [aria-hidden]")!.outerHTML;

async function open() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /Domain Admin/ }));
  });
}

const CASES: readonly (readonly [string, Look])[] = [
  ["its own drawing and color", { icon: "IconDatabase", color: "#ec4899" }],
  ["only its own color", { color: "#06b6d4" }],
  ["only its own drawing", { icon: "IconRocket" }],
  ["a drawing from the curated set", { icon: "IconBrandDocker", credential_type: "ssh_key" }],
  ["a drawing this version does not have", { icon: "IconFromALaterVersion" }],
  ["neither, from an app that sends neither", {}],
];

describe("the login picker's chips", () => {
  it.each(CASES)("draws a login with %s as the sidebar does, in the list and on its page", async (_name, look) => {
    const expected = sidebarChip(look);
    await mount(look);
    expect(rowChip()).toBe(expected);
    await open();
    expect(titleChip()).toBe(expected);
  });

  it("shows the chosen color on the drawing", async () => {
    await mount({ icon: "IconDatabase", color: "#ec4899" });
    const row = screen.getByRole("button", { name: /Domain Admin/ });
    expect(row.querySelector("svg")).toHaveStyle({ color: "#ec4899" });
    expect(row.querySelector(".text-entry-credential")).toBeNull();
  });

  it("draws an unknown drawing name as the type's, in the type's color", async () => {
    await mount({ icon: '"><img src=x onerror=alert(1)>' });
    const row = screen.getByRole("button", { name: /Domain Admin/ });
    expect(row.querySelector("img")).toBeNull();
    expect(within(row).getByText("Domain Admin")).toBeInTheDocument();
    expect(row.querySelector("svg.text-entry-credential")).not.toBeNull();
  });
});
