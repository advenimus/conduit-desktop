import { afterEach, describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { DEFAULT_ICON_PACK, ICON_PACKS, setIconPack } from "@conduit/design-system/icons";
import type { EntryType } from "../../../types/entry";
import { getEntryColor, getEntryIcon } from "../entryIcons";
import { resolveIcon } from "../iconRegistry";

interface Kind {
  label: string;
  type: EntryType | "folder";
  credentialType?: string;
  open?: boolean;
}

const KINDS: readonly Kind[] = [
  { label: "SSH", type: "ssh" },
  { label: "RDP", type: "rdp" },
  { label: "VNC", type: "vnc" },
  { label: "web", type: "web" },
  { label: "login", type: "credential", credentialType: "generic" },
  { label: "SSH key", type: "credential", credentialType: "ssh_key" },
  { label: "RD gateway", type: "credential", credentialType: "rd_gateway" },
  { label: "document", type: "document" },
  { label: "command", type: "command" },
  { label: "folder", type: "folder" },
  { label: "open folder", type: "folder", open: true },
];

function drawing({ type, open, credentialType }: Kind, customIcon?: string): string {
  const Icon = getEntryIcon(type, open, customIcon, credentialType);
  const { container, unmount } = render(<Icon size={16} />);
  const body = container.querySelector("svg")?.innerHTML ?? "";
  unmount();
  return body;
}

afterEach(() => setIconPack(DEFAULT_ICON_PACK));

describe("entry icons", () => {
  it.each(ICON_PACKS.map((pack) => pack.id))("draw a different picture for every kind of entry in %s", async (pack) => {
    await setIconPack(pack);
    const seen = new Map<string, string>();
    for (const kind of KINDS) {
      const body = drawing(kind);
      expect(body, kind.label).not.toBe("");
      expect(seen.get(body), `${kind.label} looks like another kind`).toBeUndefined();
      seen.set(body, kind.label);
    }
  }, 30_000);

  it("give an SSH key its own color, apart from a login", () => {
    expect(getEntryColor("credential", null, "ssh_key")).toEqual({ className: "text-entry-sshkey" });
    expect(getEntryColor("credential", null, "generic")).toEqual({ className: "text-entry-credential" });
    expect(getEntryColor("credential", null, null)).toEqual({ className: "text-entry-credential" });
  });

  it("let an icon or a color someone picked win over the SSH key ones", () => {
    expect(getEntryIcon("credential", false, "IconRocket", "ssh_key")).toBe(resolveIcon("IconRocket"));
    expect(getEntryColor("credential", "#123456", "ssh_key")).toEqual({ style: { color: "#123456" } });
  });
});
