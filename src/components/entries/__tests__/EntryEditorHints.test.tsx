import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

import TotpSection from "../tabs/TotpSection";
import InformationTab from "../tabs/InformationTab";
import CredentialsTab from "../tabs/CredentialsTab";
import { NO_SECRET as emptyDraft } from "../../../lib/savedSecret";

describe("one-time password setup", () => {
  it("names the key by where a person finds it, and marks issuer and account optional", () => {
    render(<TotpSection setTotpSecret={vi.fn()} totpSecret={emptyDraft} />);
    fireEvent.click(screen.getByRole("button", { name: "Enter setup key" }));
    expect(screen.getByText("Setup key (from the QR code page)")).toBeTruthy();
    expect(screen.getByText("Issuer (optional)")).toBeTruthy();
    expect(screen.getByText("Account (optional)")).toBeTruthy();
    expect(screen.queryByText(/Base32/)).toBeNull();
  });
});

describe("notes", () => {
  it("explains the encrypted marker in a help line instead of the placeholder", () => {
    render(<InformationTab tags="" setTags={vi.fn()} notes="" setNotes={vi.fn()} />);
    expect(screen.getByText(/stored encrypted when you save/)).toBeTruthy();
    const box = document.querySelector("textarea") as HTMLTextAreaElement;
    expect(box.placeholder).toBe("Optional notes");
  });
});

describe("the private key box", () => {
  const base = {
    username: "", setUsername: vi.fn(), password: emptyDraft, setPassword: vi.fn(), domain: "", setDomain: vi.fn(),
    privateKey: emptyDraft, setPrivateKey: vi.fn(), credentialId: null, onShowCredentialPicker: vi.fn(), isConnection: false,
  };

  const props = (extra: Record<string, unknown>) => ({ ...base, ...extra }) as unknown as ComponentProps<typeof CredentialsTab>;

  it("shows on an SSH entry and on an SSH key, not on a plain password", () => {
    const { unmount } = render(<CredentialsTab {...props({ entryType: "ssh" })} />);
    expect(screen.queryByText("Private key")).not.toBeNull();
    unmount();
    const key = render(<CredentialsTab {...props({ entryType: "credential", credentialType: "ssh_key" })} />);
    expect(screen.queryByText("Private key")).not.toBeNull();
    key.unmount();
    render(<CredentialsTab {...props({ entryType: "credential", credentialType: "generic" })} />);
    expect(screen.queryByText("Private key")).toBeNull();
  });

  it("stays on a password that already holds a key, so a saved key is never hidden", () => {
    render(<CredentialsTab {...props({ entryType: "credential", credentialType: "generic", privateKey: { ...emptyDraft, typed: "-----BEGIN" } })} />);
    expect(screen.queryByText("Private key")).not.toBeNull();
  });

  it("keeps the small buttons of the password and the key in their fields, in the same order", () => {
    render(<CredentialsTab {...props({ entryType: "ssh", isEditing: true, entryId: "e1" })} />);
    const inField = (name: string) => [...screen.getByLabelText(name, { selector: "input, textarea" }).parentElement!.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
    expect(inField("Password")).toEqual(["Password generator", "Password history", "Show password"]);
    expect(inField("Private key")).toEqual(["SSH key generator", "Show private key"]);
  });

  it("keeps the caret in the public key while its Copy button appears", () => {
    const keyProps = (publicKey: string) => props({ entryType: "credential", credentialType: "ssh_key", publicKey, setPublicKey: vi.fn() });
    const { rerender } = render(<CredentialsTab {...keyProps("")} />);
    const field = screen.getByRole("textbox", { name: "Public key" });
    field.focus();
    expect(screen.queryByRole("button", { name: "Copy public key" })).toBeNull();
    rerender(<CredentialsTab {...keyProps("s")} />);
    expect(screen.getByRole("button", { name: "Copy public key" })).toBeInTheDocument();
    expect(field).toHaveFocus();
  });
});
