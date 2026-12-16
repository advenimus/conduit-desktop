import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProviderStatusList from "../ProviderStatusList";
import type { ProviderStatus } from "../../../lib/provider-status";

const invoke = vi.fn();
vi.mock("../../../lib/electron", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

function status(over: Partial<ProviderStatus>): ProviderStatus {
  return {
    program: "claude",
    name: "Claude",
    path: "/Users/sam/.local/bin/claude",
    version: "2.1.335",
    testedVersion: "2.1.335",
    oldestVersion: "2.1.332",
    judgement: "tested",
    signIn: { state: "signed-in", method: "subscription" },
    signInLabel: "Claude subscription",
    help: null,
    ownKeyHelp: null,
    chatStart: { allowed: true },
    ...over,
  };
}

const CODEX = status({
  program: "codex", name: "Codex", path: "/opt/homebrew/bin/codex", version: "0.173.0", testedVersion: "0.173.0", oldestVersion: "0.173.0", signInLabel: "ChatGPT plan",
});

beforeEach(() => invoke.mockReset());

describe("the provider status list in Settings, Chats and agents", () => {
  it("shows each provider as Claude or Codex, where it is, its version against the tested one, and how it is signed in", async () => {
    invoke.mockResolvedValue({ "claude-code": status({}), codex: CODEX });
    render(<ProviderStatusList />);
    const claude = await screen.findByRole("group", { name: "Claude" });
    expect(within(claude).getByText("/Users/sam/.local/bin/claude")).toBeTruthy();
    expect(within(claude).getByText("Version 2.1.335, tested")).toBeTruthy();
    expect(within(claude).getByText("Signed in with Claude subscription")).toBeTruthy();
    const codex = screen.getByRole("group", { name: "Codex" });
    expect(within(codex).getByText("Signed in with ChatGPT plan")).toBeTruthy();
    expect(screen.queryByText("Claude Code")).toBeNull();
    expect(invoke).toHaveBeenCalledWith("provider_status", { signIn: false });
  });

  it("shows install help and a link to the install steps when a program is missing", async () => {
    invoke.mockResolvedValue({
      "claude-code": status({ path: null, version: null, judgement: "missing", signIn: { state: "unknown" }, signInLabel: "Could not check", help: "Install Claude Code, then run `claude` in a terminal once to sign in." }),
      codex: CODEX,
    });
    render(<ProviderStatusList />);
    const claude = await screen.findByRole("group", { name: "Claude" });
    expect(within(claude).getByText("Not installed")).toBeTruthy();
    expect(within(claude).getByText("Install Claude Code, then run `claude` in a terminal once to sign in.")).toBeTruthy();
    expect(within(claude).queryByText(/Signed in|Not signed in|Could not check/)).toBeNull();
    fireEvent.click(within(claude).getByRole("button", { name: "Install steps" }));
    expect(invoke).toHaveBeenCalledWith("engine_open_install_docs", { engineType: "claude-code" });
  });

  it("says when a version is too old or newer than tested", async () => {
    invoke.mockResolvedValue({
      "claude-code": status({ version: "2.1.300", judgement: "too-old", signIn: { state: "unknown" }, help: "Conduit needs Claude Code 2.1.332 or newer. To update, run `claude update` in a terminal." }),
      codex: { ...CODEX, version: "0.180.0", judgement: "newer" },
    });
    render(<ProviderStatusList />);
    const claude = await screen.findByRole("group", { name: "Claude" });
    expect(claude.querySelector("[data-cv-provider-state]")!.textContent).toBe("Needs an update");
    expect(within(claude).getByText("Version 2.1.300, needs 2.1.332 or newer")).toBeTruthy();
    expect(within(claude).getByText(/run `claude update`/)).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Codex" })).getByText("Version 0.180.0, newer than the tested 0.173.0")).toBeTruthy();
  });

  it("shows an API key sign-in as the active method, and how to switch to your own key in the program itself", async () => {
    const help = "To use your own OpenAI API key instead, run `printenv OPENAI_API_KEY | codex login --with-api-key` in a terminal where the key is set. Codex keeps the key; Conduit never sees it.";
    invoke.mockResolvedValue({
      "claude-code": status({ signIn: { state: "signed-in", method: "api-key" }, signInLabel: "Anthropic API key" }),
      codex: { ...CODEX, ownKeyHelp: help },
    });
    render(<ProviderStatusList />);
    const claude = await screen.findByRole("group", { name: "Claude" });
    expect(within(claude).getByText("Signed in with Anthropic API key")).toBeTruthy();
    expect(within(claude).queryByText(/own Anthropic API key/)).toBeNull();
    expect(within(screen.getByRole("group", { name: "Codex" })).getByText(help)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows a signed-out program with the help to sign in", async () => {
    invoke.mockResolvedValue({
      "claude-code": status({}),
      codex: { ...CODEX, signIn: { state: "signed-out" }, signInLabel: "Not signed in", help: "Sign in by running `codex login` in a terminal." },
    });
    render(<ProviderStatusList />);
    const codex = await screen.findByRole("group", { name: "Codex" });
    expect(within(codex).getByText("Not signed in")).toBeTruthy();
    expect(within(codex).getByText("Sign in by running `codex login` in a terminal.")).toBeTruthy();
  });

  it("says first whether each provider works, and keeps the version and path behind Details", async () => {
    invoke.mockResolvedValue({
      "claude-code": status({ version: "2.1.341", judgement: "newer" }),
      codex: { ...CODEX, signIn: { state: "signed-out" }, signInLabel: "Not signed in", help: "Sign in by running `codex login` in a terminal." },
    });
    render(<ProviderStatusList />);
    const claude = await screen.findByRole("group", { name: "Claude" });
    expect(claude.querySelector("[data-cv-provider-state]")!.textContent).toBe("Ready");
    const details = claude.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")!.textContent).toBe("Details");
    expect(details.textContent).toContain("Version 2.1.341, newer than the tested 2.1.335");
    expect(details.textContent).toContain("/Users/sam/.local/bin/claude");
    const codex = screen.getByRole("group", { name: "Codex" });
    expect(codex.querySelector("[data-cv-provider-state]")!.textContent).toBe("Needs attention: sign in");
  });

  it("checks the install when it opens, and the sign-in only on request", async () => {
    invoke.mockResolvedValueOnce({ "claude-code": status({ signIn: { state: "not-checked" }, signInLabel: "Not checked yet" }), codex: CODEX });
    invoke.mockResolvedValue({ "claude-code": status({}), codex: CODEX });
    render(<ProviderStatusList />);
    const claude = await screen.findByRole("group", { name: "Claude" });
    fireEvent.click(screen.getByRole("button", { name: "Check sign-in" }));
    expect(await within(claude).findByText("Signed in with Claude subscription")).toBeTruthy();
    expect(invoke.mock.calls.filter(([channel]) => channel === "provider_status")).toEqual([
      ["provider_status", { signIn: false }],
      ["provider_status", { signIn: true }],
    ]);
  });

  it("shows one state per provider: Not checked, with no dot and no sign-in line, until a check says Ready", async () => {
    invoke.mockResolvedValueOnce({ "claude-code": status({ signIn: { state: "not-checked" }, signInLabel: "Not checked yet" }), codex: { ...CODEX, signIn: { state: "unknown" }, signInLabel: "Could not check" } });
    invoke.mockResolvedValue({ "claude-code": status({}), codex: CODEX });
    render(<ProviderStatusList />);
    const claude = await screen.findByRole("group", { name: "Claude" });
    const state = () => claude.querySelector("[data-cv-provider-state]")!;
    expect(state().textContent).toBe("Not checked");
    expect(state().querySelector("[data-cv-state], svg")).toBeNull();
    expect(within(claude).queryByText(/Ready|not checked yet/)).toBeNull();
    const codex = screen.getByRole("group", { name: "Codex" });
    expect(codex.querySelector("[data-cv-provider-state]")!.textContent).toBe("Could not check");
    expect(within(codex).getAllByText("Could not check")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Check sign-in" }));
    expect(await within(claude).findByText("Ready")).toBeTruthy();
  });
});
