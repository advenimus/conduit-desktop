import { describe, expect, it } from "vitest";
import type { EntryMeta, EntryType } from "../../../types/entry";
import { entryAddress } from "../entryAddress";

const address = (entry_type: EntryType, over: Partial<Pick<EntryMeta, "host" | "username">> = {}) =>
  entryAddress({ entry_type, host: null, username: null, ...over });

const USER = "admin";
const SECRET = "not-shown";
const LOGIN = `${USER}:${SECRET}`;

describe("entryAddress", () => {
  it.each<EntryType>(["ssh", "rdp", "vnc"])("of %s is the host", (type) => {
    expect(address(type, { host: " 10.0.10.11 ", username: "deploy" })).toBe("10.0.10.11");
    expect(address(type, { host: "  " })).toBeNull();
    expect(address(type)).toBeNull();
  });

  it.each<EntryType>(["ssh", "rdp", "vnc"])("of %s leaves out a login typed into the host field", (type) => {
    expect(address(type, { host: `${USER}@10.9.0.9` })).toBe("10.9.0.9");
    for (const host of [`${LOGIN}@10.9.0.9`, `${LOGIN}@${SECRET}`, LOGIN, `10.9.0.9 ${LOGIN}`, `${USER}@`]) {
      expect(address(type, { host }), host).toBeNull();
    }
  });

  it.each(["web-01", "web_01.acme.example", "bücher.example", "10.0.0.1:2222", "10.0.0.1::5901", "2001:db8::7", "fe80::1%en0", "[2001:db8::7]:22"])(
    "of a connection to %s is what was typed",
    (host) => expect(address("ssh", { host })).toBe(host),
  );

  it.each([
    ["https://grafana.acme.example", "grafana.acme.example"],
    ["grafana.acme.example", "grafana.acme.example"],
    ["HTTP://Grafana.acme.example/d/abc?orgId=1#top", "grafana.acme.example"],
    ["https://grafana.acme.example:443/", "grafana.acme.example"],
    ["http://10.0.0.1:80", "10.0.0.1"],
    ["https://10.0.0.1:8443/login", "10.0.0.1:8443"],
    ["localhost:3000", "localhost:3000"],
    ["https:/grafana.acme.example", "grafana.acme.example"],
    ["http://[fe80::1]:8080/x", "[fe80::1]:8080"],
    ["https://Bücher.example:8443/a", "bücher.example:8443"],
    ["https://例子.中国", "例子.中国"],
    ["http://192.168.001.010", "192.168.001.010"],
    ["https://social.example/@acme", "social.example"],
  ])("of the web address %s is %s", (host, shown) => {
    expect(address("web", { host })).toBe(shown);
  });

  it.each([
    ["before the host", `https://${LOGIN}@router.example/`, "router.example"],
    ["before the host, with no scheme", `${LOGIN}@router.example`, "router.example"],
    ["before the host, with no slashes", `https:${LOGIN}@router.example`, "router.example"],
    ["before the host and a port", `https://${USER}@router.example:8443`, "router.example:8443"],
    ["in the query", `https://router.example/?user=${USER}&key=${SECRET}`, "router.example"],
    ["after the #", `https://router.example/#${SECRET}`, "router.example"],
  ])("never shows a login that sits %s", (_where, host, shown) => {
    expect(address("web", { host })).toBe(shown);
  });

  it.each(["/", "?", "#", "\\"])("shows no part of a login whose password holds a raw %s", (sign) => {
    const broken = [`12${sign}34`, `${sign}34`, `1@2${sign}34`].map((password) => [USER, password].join(":"));
    for (const login of [...broken, `acme${sign}${LOGIN}`]) {
      const host = `${login}@router.example`;
      for (const typed of [host, `https://${host}`, `https://${host}/login`]) expect(address("web", { host: typed }), typed).toBeNull();
    }
  });

  it.each([
    `https://${LOGIN}`,
    `https://${LOGIN}/x@router.example`,
    "my router",
    "https://",
    "javascript:alert(1)",
    "file:///Users/me/notes.html",
    " ",
  ])("shows nothing rather than the raw text of %s", (host) => {
    expect(address("web", { host })).toBeNull();
  });

  it("of a login is its user name, whatever kind of login it is", () => {
    expect(address("credential", { username: " svc-admin ", host: "ignored.example" })).toBe("svc-admin");
    expect(address("credential", { username: "" })).toBeNull();
    expect(address("credential")).toBeNull();
  });

  it.each<EntryType>(["document", "command"])("of a %s is nothing", (type) => {
    expect(address(type, { host: "10.0.0.1", username: "root" })).toBeNull();
  });

  it("of a type this version does not know is nothing", () => {
    expect(address("telnet" as EntryType, { host: "10.0.0.1" })).toBeNull();
  });
});
