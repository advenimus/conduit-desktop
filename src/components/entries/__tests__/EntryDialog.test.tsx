import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import EntryDialog from "../EntryDialog";
import { useEntryStore } from "../../../stores/entryStore";
import { useTeamStore } from "../../../stores/teamStore";
import { useVaultStore } from "../../../stores/vaultStore";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

const createEntry = vi.fn(async () => ({ id: "new" }));
const getEntry = vi.fn();
const updateEntry = vi.fn(async (_id: string, _fields: Record<string, unknown>) => true);

function setup() {
  useVaultStore.setState({
    vaultType: "personal",
    currentVaultPath: "/v/Acme Infrastructure.conduit",
    teamVaultId: null,
    credentials: [],
    loadCredentials: vi.fn(async () => undefined),
  } as never);
  useEntryStore.setState({ entries: [], createEntry, getEntry, updateEntry } as never);
  useTeamStore.setState({ teamVaults: [], getEffectiveRole: () => null } as never);
}

const panel = () => document.querySelector("[data-dialog-content]") as HTMLElement;
const scrim = () => panel().parentElement as HTMLElement;
const heading = () => within(panel()).getByRole("heading", { level: 2 });
const buttonTexts = (root: Element) => [...root.querySelectorAll("button")].map((b) => b.textContent?.trim() ?? "");
const labelWithText = (text: string) =>
  [...panel().querySelectorAll("label")].find((l) => l.querySelector("span")?.textContent === text) as HTMLLabelElement;

beforeEach(() => {
  setup();
  createEntry.mockClear();
  updateEntry.mockClear();
  getEntry.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("EntryDialog names", () => {
  it("titles each type in lower case, with entry only after a protocol", () => {
    const titles: string[] = [];
    for (const [type, credentialType] of [["credential", "generic"], ["document", null], ["command", null], ["web", null], ["ssh", null]] as const) {
      const { unmount } = render(<EntryDialog onClose={vi.fn()} presetType={type} presetCredentialType={credentialType ?? undefined} />);
      titles.push(heading().textContent ?? "");
      unmount();
    }
    expect(titles).toEqual(["New password", "New document", "New command", "New web entry", "New SSH entry"]);
  });

  it("titles a password entry with the picker's name, not the stored type", () => {
    render(<EntryDialog onClose={vi.fn()} presetType="credential" presetCredentialType="generic" />);
    expect(heading().textContent).toBe("New password");
    expect(panel().textContent).not.toMatch(/CREDENTIAL|WEB\b/);
  });

  it("keeps Create pressable with no name, and says a name is needed under the field", async () => {
    render(<EntryDialog onClose={vi.fn()} presetType="credential" presetCredentialType="generic" />);
    const create = screen.getByRole("button", { name: "Create" });
    expect((create as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(create);
    expect(await screen.findByText("Enter a name")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Domain admin login"), { target: { value: "Backup login" } });
    expect(screen.queryByText("Enter a name")).toBeNull();
  });

  it("suggests a name that fits the type", () => {
    const { unmount } = render(<EntryDialog onClose={vi.fn()} presetType="credential" presetCredentialType="ssh_key" />);
    expect(screen.getByPlaceholderText("Deploy key")).toBeTruthy();
    unmount();
    render(<EntryDialog onClose={vi.fn()} presetType="ssh" />);
    expect(screen.getByPlaceholderText("Production server")).toBeTruthy();
  });
});

describe("EntryDialog type step", () => {
  it("is a Dialog titled New entry at 560px with the vault strip and the type rows", () => {
    render(<EntryDialog onClose={vi.fn()} />);
    expect(heading().textContent).toBe("New entry");
    expect(panel().style.maxWidth).toBe("560px");
    expect(panel().textContent).toContain("Saving to");
    expect(panel().textContent).toContain("Saving to Acme Infrastructure");
    expect(panel().textContent).not.toContain(".conduit");
    expect([...panel().querySelectorAll("button[aria-describedby]")].map((b) => b.getAttribute("aria-label"))).toEqual(["SSH", "RDP", "VNC", "Web", "RD Gateway", "Document", "Command", "Password", "SSH key"]);
    expect(panel().querySelector("form")).toBeNull();
  });

  it("draws the group labels without CSS uppercase and the types as rows led by their entry chip", () => {
    render(<EntryDialog onClose={vi.fn()} />);
    const label = screen.getByText("Connections");
    expect(label.className).not.toMatch(/uppercase|tracking/);
    expect(label.className).toContain("text-meta");
    const ssh = screen.getByRole("button", { name: "SSH" });
    expect(ssh.className).not.toMatch(/bg-well|border-card-border|text-entry-/);
    const glyph = (name: string) => screen.getByRole("button", { name }).querySelector("svg")?.getAttribute("class") ?? "";
    expect(glyph("SSH")).toContain("text-entry-ssh");
    expect(glyph("Web")).toContain("text-entry-web");
    expect(glyph("SSH key")).toContain("text-entry-sshkey");
    expect(glyph("RD Gateway")).toContain("text-entry-rdp");
  });

  it("keeps today's close behavior: no Escape, no scrim click, the close button closes", () => {
    const onClose = vi.fn();
    render(<EntryDialog onClose={onClose} />);
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.mouseDown(scrim());
    fireEvent.click(scrim());
    expect(onClose).not.toHaveBeenCalled();
    expect(panel()).not.toBeNull();
    fireEvent.click(within(panel()).getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("EntryDialog form step", () => {
  it("opens the form at 768px inside one form with the nav, the fields and the footer", () => {
    render(<EntryDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "SSH" }));
    expect(heading().textContent).toBe("New SSH entry");
    expect(panel().style.maxWidth).toBe("768px");
    const form = panel().querySelector("form[data-cv-dialog-form]") as HTMLFormElement;
    expect(form).not.toBeNull();
    expect(form.contains(heading())).toBe(true);
    const footer = form.lastElementChild as HTMLElement;
    expect(footer.hasAttribute("data-cv-dialog-footer")).toBe(true);
    expect(buttonTexts(footer)).toEqual(["Back", "Cancel", "Create"]);
    expect(within(footer).getByRole("button", { name: "Create" }).getAttribute("type")).toBe("submit");
  });

  it("uses NavList for the tabs, with group labels in title case and the selected tab marked", () => {
    render(<EntryDialog onClose={vi.fn()} presetType="rdp" />);
    const nav = panel().querySelector("nav") as HTMLElement;
    expect(buttonTexts(nav)).toEqual(["General", "Credentials", "Information", "Display", "Resources", "Security", "Gateway"]);
    expect(within(nav).getByText("Common").className).not.toMatch(/uppercase/);
    expect(within(nav).getByText("Connection")).toBeTruthy();
    const general = within(nav).getByRole("button", { name: "General" });
    expect(general.hasAttribute("data-selected")).toBe(true);
    fireEvent.click(within(nav).getByRole("button", { name: "Display" }));
    expect(within(nav).getByRole("button", { name: "Display" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("combobox", { name: "Resolution" })).toBeTruthy();
  });

  it("shows group labels only when the nav has two or more groups", () => {
    render(<EntryDialog onClose={vi.fn()} presetType="ssh" />);
    const nav = panel().querySelector("nav") as HTMLElement;
    expect(buttonTexts(nav)).toEqual(["General", "Credentials", "Information"]);
    expect(within(nav).queryByText("Common")).toBeNull();
  });

  it("keeps one height from page to page, and lets the body shrink in a short window", () => {
    render(<EntryDialog onClose={vi.fn()} presetType="ssh" />);
    const body = () => (panel().querySelector("nav") as HTMLElement).closest(".border-y") as HTMLElement;
    const classes = () => body().className.split(" ");
    expect(classes()).toEqual(expect.arrayContaining(["h-114", "min-h-0"]));
    fireEvent.click(screen.getByRole("button", { name: "Information" }));
    expect(classes()).toEqual(expect.arrayContaining(["h-114", "min-h-0"]));
    expect(classes()).not.toContain("flex-1");
  });

  it("wraps each single field in its label, the first span holding the exact text", () => {
    render(<EntryDialog onClose={vi.fn()} presetType="rdp" />);
    const name = labelWithText("Name*");
    expect(name.querySelector("input")?.getAttribute("placeholder")).toBe("Production server");
    expect(labelWithText("Host").querySelector("input")?.getAttribute("placeholder")).toBe("192.168.1.1");
    expect(labelWithText("Port").querySelector("input")?.getAttribute("type")).toBe("number");
    expect(labelWithText("Domain").querySelector("input")?.getAttribute("placeholder")).toBe("DOMAIN");
    const appearance = [...panel().querySelectorAll("label")].find((l) => l.textContent === "Appearance");
    expect(appearance).toBeTruthy();
    expect(buttonTexts(appearance!.parentElement!)).toEqual(["Default icon", "Default color"]);
  });

  it("keeps the Credentials tab's controls in today's order", () => {
    render(<EntryDialog onClose={vi.fn()} presetType="rdp" />);
    fireEvent.click(screen.getByRole("button", { name: "Credentials" }));
    const password = [...panel().querySelectorAll("label")].find((l) => l.textContent === "Password")!;
    const group = password.parentElement as HTMLElement;
    expect(group.querySelector("input")?.getAttribute("type")).toBe("password");
    expect([...group.querySelectorAll("button")].map((b) => b.getAttribute("title"))).toEqual(["Password generator", "Show password"]);
    expect(screen.getByRole("button", { name: "Import QR code" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Enter setup key" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "None, use the entry's own login" })).toBeTruthy();
  });

  it("shows the SSH username error as data-cv-error and switches to the Credentials tab", () => {
    render(<EntryDialog onClose={vi.fn()} presetType="ssh" />);
    fireEvent.change(labelWithText("Name*").querySelector("input")!, { target: { value: "db-01" } });
    fireEvent.submit(panel().querySelector("form")!);
    const error = panel().querySelector("[data-cv-error]");
    expect(error?.textContent).toBe("Username is required for SSH connections");
    // On the buttons' line, so the window keeps its height and the buttons stay under the pointer.
    expect(error?.closest("[data-cv-dialog-footer]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Credentials" }).hasAttribute("data-selected")).toBe(true);
    expect(createEntry).not.toHaveBeenCalled();
    expect(labelWithText("Username*").querySelector("input")!.getAttribute("aria-invalid")).toBe("true");
  });

  it("keeps a new entry's required fields neutral until a save attempt or until the field is left empty", () => {
    render(<EntryDialog onClose={vi.fn()} presetType="ssh" />);
    const name = labelWithText("Name*").querySelector("input")!;
    expect(name.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByText("Enter a name")).toBeNull();
    fireEvent.change(name, { target: { value: "db-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Credentials" }));
    const username = labelWithText("Username*").querySelector("input")!;
    expect(username.getAttribute("aria-invalid")).toBeNull();
    fireEvent.blur(username);
    expect(username.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(username, { target: { value: "deploy" } });
    expect(username.getAttribute("aria-invalid")).toBeNull();
  });

  it("shows the name error once the empty Name field is left", () => {
    render(<EntryDialog onClose={vi.fn()} presetType="credential" presetCredentialType="generic" />);
    const name = labelWithText("Name*").querySelector("input")!;
    fireEvent.blur(name);
    expect(screen.getByText("Enter a name")).toBeTruthy();
  });

  it("explains the RDP hostname in one plain line, without a hosts file path", () => {
    render(<EntryDialog onClose={vi.fn()} presetType="rdp" />);
    fireEvent.click(screen.getByRole("button", { name: "Security" }));
    expect(screen.getByText("Connects by this name instead of the IP")).toBeTruthy();
    expect(panel().textContent).not.toMatch(/etc[\\/]hosts/);
  });

  it("keeps the close behavior in the form step", () => {
    const onClose = vi.fn();
    render(<EntryDialog onClose={onClose} presetType="ssh" />);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(within(panel()).getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("EntryDialog RDP gateway picker", () => {
  const nameField = () => labelWithText("Name*").querySelector("input")!;
  const nav = () => panel().querySelector("nav")!;
  const openGateway = () => fireEvent.click(within(nav()).getByRole("button", { name: "Gateway" }));
  const created = () => (createEntry.mock.calls as unknown as [Record<string, unknown>][]).map((c) => c[0]);

  beforeEach(() => {
    useEntryStore.setState({
      entries: [{ id: "g1", name: "East", entry_type: "credential", credential_type: "rd_gateway", config: { gatewayHostname: "east" } }],
    } as never);
  });

  it("saves the picked gateway's id", async () => {
    render(<EntryDialog onClose={vi.fn()} presetType="rdp" />);
    fireEvent.change(nameField(), { target: { value: "app-01" } });
    openGateway();
    fireEvent.change(screen.getByRole("combobox", { name: "Gateway" }), { target: { value: "g1" } });
    fireEvent.submit(panel().querySelector("form")!);
    await vi.waitFor(() => expect(createEntry).toHaveBeenCalledTimes(1));
    expect((created()[0].config as Record<string, unknown>).gatewayId).toBe("g1");
  });

  it("saves no gateway keys for an entry with no gateway", async () => {
    render(<EntryDialog onClose={vi.fn()} presetType="rdp" />);
    fireEvent.change(nameField(), { target: { value: "app-01" } });
    fireEvent.submit(panel().querySelector("form")!);
    await vi.waitFor(() => expect(createEntry).toHaveBeenCalledTimes(1));
    expect(Object.keys(created()[0].config as object).filter((k) => k.startsWith("gateway"))).toEqual([]);
  });

  it("creates a gateway from the picker and selects it", async () => {
    createEntry.mockResolvedValueOnce({ id: "g-new" } as never);
    render(<EntryDialog onClose={vi.fn()} presetType="rdp" />);
    openGateway();
    fireEvent.click(screen.getByRole("button", { name: "New gateway..." }));
    const dialogs = () => [...document.querySelectorAll("[data-dialog-content]")] as HTMLElement[];
    expect(dialogs()).toHaveLength(2);
    const nested = dialogs()[1];
    expect(within(nested).getByRole("heading", { level: 2 }).textContent).toBe("New RD Gateway");
    fireEvent.change(within(nested).getByPlaceholderText("Office gateway"), { target: { value: "New gw" } });
    fireEvent.click(within(nested.querySelector("nav")!).getByRole("button", { name: "Server" }));
    fireEvent.change(within(nested).getByLabelText("Gateway server"), { target: { value: "gw.new" } });
    fireEvent.submit(nested.querySelector("form")!);
    await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
    expect(created()[0]).toMatchObject({ entry_type: "credential", credential_type: "rd_gateway" });
    expect((screen.getByRole("combobox", { name: "Gateway" }) as HTMLSelectElement).value).toBe("g-new");
  });
});

describe("EntryDialog RD Gateway object", () => {
  const nav = () => panel().querySelector("nav")!;
  const tab = (name: string) => fireEvent.click(within(nav()).getByRole("button", { name }));
  const created = () => (createEntry.mock.calls as unknown as [Record<string, unknown>][]).map((c) => c[0]);

  function start() {
    render(<EntryDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "RD Gateway" }));
    fireEvent.change(labelWithText("Name*").querySelector("input")!, { target: { value: "Office gateway" } });
  }

  it("opens with the gateway tabs and title", () => {
    start();
    expect(heading().textContent).toBe("New RD Gateway");
    expect(buttonTexts(nav())).toEqual(["General", "Information", "Server", "Login"]);
  });

  it("needs a server before it saves", () => {
    start();
    fireEvent.submit(panel().querySelector("form")!);
    expect(createEntry).not.toHaveBeenCalled();
    expect(panel().querySelector("[data-cv-error]")?.textContent).toBe("Enter a gateway server.");
    expect(within(nav()).getByRole("button", { name: "Server" }).hasAttribute("data-selected")).toBe(true);
  });

  it("saves the address in config and a typed login in the login columns", async () => {
    start();
    tab("Server");
    const server = screen.getByLabelText("Gateway server");
    fireEvent.change(server, { target: { value: "gw.example.com:8443" } });
    fireEvent.blur(server);
    tab("Login");
    fireEvent.change(labelWithText("Username").querySelector("input")!, { target: { value: "CORP\\gwuser" } });
    fireEvent.change(labelWithText("Password").querySelector("input")!, { target: { value: "s3cret" } });
    fireEvent.submit(panel().querySelector("form")!);
    await vi.waitFor(() => expect(createEntry).toHaveBeenCalledTimes(1));
    expect(created()[0]).toMatchObject({
      entry_type: "credential",
      credential_type: "rd_gateway",
      credential_id: null,
      username: "CORP\\gwuser",
      password: "s3cret",
      config: { gatewayHostname: "gw.example.com", gatewayPort: 8443, gatewayLoginSource: "own" },
    });
    expect(Object.keys(created()[0].config as object).sort()).toEqual(["gatewayHostname", "gatewayLoginSource", "gatewayPort"]);
  });

  it("links a saved credential and never offers a gateway as the login", async () => {
    useVaultStore.setState({
      credentials: [
        { id: "c1", name: "Gateway Admin", username: "gwadmin", domain: null, tags: [], credential_type: null, created_at: "" },
        { id: "g9", name: "Other gateway", username: null, domain: null, tags: [], credential_type: "rd_gateway", created_at: "" },
      ],
    } as never);
    start();
    tab("Server");
    fireEvent.change(screen.getByLabelText("Gateway server"), { target: { value: "gw" } });
    tab("Login");
    fireEvent.click(screen.getByRole("radio", { name: "Use a saved credential" }));
    fireEvent.click(screen.getByRole("button", { name: "Saved credential" }));
    expect(screen.queryByText("Other gateway")).toBeNull();
    fireEvent.click(screen.getByText("Gateway Admin"));
    fireEvent.submit(panel().querySelector("form")!);
    await vi.waitFor(() => expect(createEntry).toHaveBeenCalledTimes(1));
    expect(created()[0]).toMatchObject({
      credential_id: null,
      username: null,
      password: null,
      domain: null,
      config: { gatewayHostname: "gw", gatewayLoginSource: "credential", gatewayCredentialId: "c1" },
    });
  });

  it("asks for a saved credential when that option has none picked", () => {
    start();
    tab("Server");
    fireEvent.change(screen.getByLabelText("Gateway server"), { target: { value: "gw" } });
    tab("Login");
    fireEvent.click(screen.getByRole("radio", { name: "Use a saved credential" }));
    fireEvent.submit(panel().querySelector("form")!);
    expect(createEntry).not.toHaveBeenCalled();
    expect(within(nav()).getByRole("button", { name: "Login" }).hasAttribute("data-selected")).toBe(true);
  });

  it("can use the RDP entry's login", async () => {
    start();
    tab("Server");
    fireEvent.change(screen.getByLabelText("Gateway server"), { target: { value: "gw" } });
    tab("Login");
    fireEvent.click(screen.getByRole("radio", { name: "Use the RDP entry's login" }));
    fireEvent.submit(panel().querySelector("form")!);
    await vi.waitFor(() => expect(createEntry).toHaveBeenCalledTimes(1));
    expect(created()[0]).toMatchObject({ credential_id: null, username: null, password: null, config: { gatewayLoginSource: "connection" } });
  });

  it("drops the gateway sub-type when the user goes Back and picks a connection", async () => {
    start();
    fireEvent.click(within(panel()).getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "RDP" }));
    fireEvent.change(labelWithText("Name*").querySelector("input")!, { target: { value: "app-01" } });
    fireEvent.submit(panel().querySelector("form")!);
    await vi.waitFor(() => expect(createEntry).toHaveBeenCalledTimes(1));
    expect(created()[0]).toMatchObject({ entry_type: "rdp", credential_type: undefined });
  });

  it("loads a saved gateway and says how many RDP entries use it", async () => {
    useEntryStore.setState({
      entries: [
        { id: "r1", name: "a", entry_type: "rdp", credential_type: null, config: { gatewayId: "g1" } },
        { id: "r2", name: "b", entry_type: "rdp", credential_type: null, config: { gatewayId: "g1" } },
      ],
    } as never);
    getEntry.mockResolvedValue({
      id: "g1", name: "Office gateway", entry_type: "credential", credential_type: "rd_gateway", credential_id: "c1",
      username: null, password: null, domain: null, private_key: null, totp_secret: null, icon: null, color: null,
      tags: [], notes: null, host: null, port: null, folder_id: null,
      config: { gatewayHostname: "gw.example.com", gatewayLoginSource: "own" },
    });
    render(<EntryDialog onClose={vi.fn()} editingEntryId="g1" />);
    await vi.waitFor(() => expect(heading().textContent).toBe("Edit RD Gateway"));
    tab("Server");
    expect((screen.getByLabelText("Gateway server") as HTMLInputElement).value).toBe("gw.example.com");
    expect(screen.getByText("Used by 2 RDP entries.")).toBeTruthy();
    tab("Login");
    expect((screen.getByRole("radio", { name: "Use a saved credential" }) as HTMLInputElement).checked).toBe(true);
  });

  it("moves an older gateway's column link into the config when it is saved again", async () => {
    useVaultStore.setState({
      credentials: [{ id: "c1", name: "Gateway Admin", username: "gwadmin", domain: null, tags: [], credential_type: null, created_at: "" }],
    } as never);
    getEntry.mockResolvedValue({
      id: "g1", name: "Office gateway", entry_type: "credential", credential_type: "rd_gateway", credential_id: "c1",
      username: null, password: null, domain: null, private_key: null, totp_secret: null, icon: null, color: null,
      tags: [], notes: null, host: null, port: null, folder_id: null,
      config: { gatewayHostname: "gw.example.com", gatewayLoginSource: "own" },
    });
    render(<EntryDialog onClose={vi.fn()} editingEntryId="g1" />);
    await vi.waitFor(() => expect(heading().textContent).toBe("Edit RD Gateway"));
    tab("Login");
    expect(screen.getByRole("button", { name: "Saved credential" }).textContent).toBe("Gateway Admin");
    fireEvent.submit(panel().querySelector("form")!);
    await vi.waitFor(() => expect(updateEntry).toHaveBeenCalledTimes(1));
    expect(updateEntry.mock.calls[0][1]).toMatchObject({
      credential_id: null,
      config: { gatewayLoginSource: "credential", gatewayCredentialId: "c1" },
    });
  });

  it("loads a gateway whose saved credential is linked in the config", async () => {
    useVaultStore.setState({
      credentials: [{ id: "c1", name: "Gateway Admin", username: "gwadmin", domain: null, tags: [], credential_type: null, created_at: "" }],
    } as never);
    getEntry.mockResolvedValue({
      id: "g1", name: "Office gateway", entry_type: "credential", credential_type: "rd_gateway", credential_id: null,
      username: null, password: null, domain: null, private_key: null, totp_secret: null, icon: null, color: null,
      tags: [], notes: null, host: null, port: null, folder_id: null,
      config: { gatewayHostname: "gw.example.com", gatewayLoginSource: "credential", gatewayCredentialId: "c1" },
    });
    render(<EntryDialog onClose={vi.fn()} editingEntryId="g1" />);
    await vi.waitFor(() => expect(heading().textContent).toBe("Edit RD Gateway"));
    tab("Login");
    expect((screen.getByRole("radio", { name: "Use a saved credential" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("button", { name: "Saved credential" }).textContent).toBe("Gateway Admin");
  });
});

describe("EntryDialog opened on a type from a menu", () => {
  it.each([["ssh", "22", "New SSH entry"], ["rdp", "3389", "New RDP entry"], ["vnc", "5900", "New VNC entry"]] as const)(
    "starts a %s entry on its default port",
    (type, port, title) => {
      render(<EntryDialog onClose={vi.fn()} presetType={type} />);
      expect(heading().textContent).toBe(title);
      expect((labelWithText("Port").querySelector("input") as HTMLInputElement).value).toBe(port);
    },
  );

  it("starts an SSH key credential as an SSH key, not a password", () => {
    render(<EntryDialog onClose={vi.fn()} presetType="credential" presetCredentialType="ssh_key" />);
    expect(heading().textContent).toBe("New SSH key");
  });

  it("starts a credential with no sub-type the same as picking Password", () => {
    const formLabels = () => [heading().textContent, ...[...panel().querySelectorAll("label")].map((l) => l.textContent)];
    const picked = render(<EntryDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Password" }));
    const expected = formLabels();
    picked.unmount();
    render(<EntryDialog onClose={vi.fn()} presetType="credential" />);
    expect(formLabels()).toEqual(expected);
  });

  it("keeps Back so the type can still be changed", () => {
    render(<EntryDialog onClose={vi.fn()} presetType="web" />);
    const footer = panel().querySelector("[data-cv-dialog-footer]") as HTMLElement;
    expect(buttonTexts(footer)).toEqual(["Back", "Cancel", "Create"]);
    fireEvent.click(within(footer).getByRole("button", { name: "Back" }));
    expect(heading().textContent).toBe("New entry");
    fireEvent.click(screen.getByRole("button", { name: "SSH" }));
    expect(heading().textContent).toBe("New SSH entry");
  });

  it("drops the default port when Back is used to pick a type without one", async () => {
    render(<EntryDialog onClose={vi.fn()} presetType="ssh" />);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Document" }));
    fireEvent.change(labelWithText("Name*").querySelector("input")!, { target: { value: "Runbook" } });
    fireEvent.submit(panel().querySelector("form")!);
    await waitFor(() => expect(createEntry).toHaveBeenCalledWith(expect.objectContaining({ entry_type: "document", port: null })));
  });

  it("drops the SSH key sub-type when Back is used to pick a connection", () => {
    render(<EntryDialog onClose={vi.fn()} presetType="credential" presetCredentialType="ssh_key" />);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "SSH" }));
    expect(heading().textContent).toBe("New SSH entry");
  });
});

describe("EntryDialog while loading an entry", () => {
  it("has no close button and ignores Escape", () => {
    getEntry.mockReturnValue(new Promise(() => undefined));
    const onClose = vi.fn();
    render(<EntryDialog onClose={onClose} editingEntryId="e1" />);
    expect(panel().textContent).toContain("Loading entry...");
    expect(within(panel()).queryByRole("button")).toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("EntryDialog with saved secrets", () => {
  const nav = () => panel().querySelector("nav")!;
  const tab = (name: string) => fireEvent.click(within(nav()).getByRole("button", { name }));
  const saved = () => updateEntry.mock.calls[0][1];
  const passwordInput = () => panel().querySelector('input[type="password"]') as HTMLInputElement;

  async function editWeb() {
    getEntry.mockResolvedValue({
      id: "w1", name: "Intranet", entry_type: "web", credential_type: null, credential_id: null,
      username: "ana", domain: null, icon: null, color: null, tags: [], notes: null, host: "https://intra", port: null, folder_id: null,
      config: { totp_issuer: "Intra", totp_algorithm: "SHA1", totp_digits: 6, totp_period: 30 },
      has_password: true, has_private_key: false, has_totp: true,
    });
    render(<EntryDialog onClose={vi.fn()} editingEntryId="w1" />);
    await vi.waitFor(() => expect(heading().textContent).toBe("Edit web entry"));
    tab("Credentials");
  }

  const save = async () => {
    fireEvent.submit(panel().querySelector("form")!);
    await vi.waitFor(() => expect(updateEntry).toHaveBeenCalledTimes(1));
  };

  it("never loads the saved password: the field is empty and says one is saved", async () => {
    await editWeb();
    expect(passwordInput().value).toBe("");
    expect(panel().querySelector('[data-cv-saved-secret="kept"]')?.textContent).toContain("A password is saved");
  });

  it("keeps an unchanged password and one-time password: a save sends neither", async () => {
    await editWeb();
    tab("General");
    fireEvent.change(labelWithText("Name*").querySelector("input")!, { target: { value: "Intranet 2" } });
    await save();
    expect(saved()).toEqual({ name: "Intranet 2" });
  });

  it("replaces the password with what the user types", async () => {
    await editWeb();
    fireEvent.change(passwordInput(), { target: { value: "typed-new" } });
    await save();
    expect(saved()).toEqual({ password: "typed-new" });
  });

  it("clears the password on request", async () => {
    await editWeb();
    fireEvent.click(within(panel().querySelector('[data-cv-saved-secret="kept"]') as HTMLElement).getByRole("button", { name: "Remove" }));
    await save();
    expect(saved()).toEqual({ password: null });
  });

  it("removes a saved one-time password and its settings on request", async () => {
    await editWeb();
    const totpCard = screen.getByRole("group", { name: "One-time password" });
    fireEvent.click(within(totpCard).getByRole("button", { name: "Remove" }));
    expect(panel().textContent).toContain("The saved one-time password will be removed when you save.");
    await save();
    expect(saved()).toMatchObject({ totp_secret: null });
    expect((saved() as { config?: Record<string, unknown> }).config?.totp_issuer).toBeUndefined();
  });
});

describe("EntryDialog given another entry while open", () => {
  const nav = () => panel().querySelector("nav")!;
  const tab = (name: string) => fireEvent.click(within(nav()).getByRole("button", { name }));
  const sshEntry = (id: string, name: string, config: Record<string, unknown> | null) => ({
    id, name, entry_type: "ssh", credential_type: null, credential_id: null,
    username: "ops", domain: null, icon: null, color: null, tags: [], notes: null, host: `${id}.example.test`, port: 22, folder_id: null,
    config, has_password: true, has_private_key: true, has_totp: false,
  });

  it("shows the second entry fresh: nothing revealed and none of the first entry's settings", async () => {
    getEntry.mockImplementation(async (id: string) =>
      id === "a" ? sshEntry("a", "Alpha", { ssh_auth_method: "key" }) : sshEntry("b", "Bravo", null),
    );
    const { rerender } = render(<EntryDialog onClose={vi.fn()} editingEntryId="a" />);
    await vi.waitFor(() => expect((labelWithText("Name*").querySelector("input") as HTMLInputElement).value).toBe("Alpha"));
    tab("Credentials");
    fireEvent.change(panel().querySelector('input[type="password"]')!, { target: { value: "fake-typed-pass" } });
    fireEvent.click(within(panel()).getByRole("button", { name: "Show password" }));
    expect(panel().querySelector('input[type="text"][value="fake-typed-pass"]')).not.toBeNull();

    rerender(<EntryDialog onClose={vi.fn()} editingEntryId="b" />);
    await vi.waitFor(() => expect(getEntry).toHaveBeenCalledWith("b"));
    await vi.waitFor(() => expect(panel().textContent).not.toContain("Loading entry..."));

    const values = [...panel().querySelectorAll("input, textarea")].map((i) => (i as HTMLInputElement).value);
    expect(values).not.toContain("fake-typed-pass");
    if (!within(nav()).getByRole("button", { name: "Credentials" }).hasAttribute("data-selected")) tab("Credentials");
    expect(within(panel()).queryByRole("button", { name: "Hide password" })).toBeNull();
    expect(within(panel()).getByRole("radio", { name: "Default" }).getAttribute("aria-checked")).toBe("true");
    tab("General");
    expect((labelWithText("Name*").querySelector("input") as HTMLInputElement).value).toBe("Bravo");
  });
});
