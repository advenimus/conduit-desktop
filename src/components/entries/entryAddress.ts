import type { EntryMeta } from "../../types/entry";

const HAS_SCHEME = /^(?:https?:|[a-z][a-z0-9+.-]*:\/\/)/i;

/** After the scheme: what the parser reads as login, host and port, and what it reads as the path and the rest. */
const PARTS = /^[^:]+:[/\\]*([^/\\?#]*)(.*)$/s;
const LOGIN_WITH_PASSWORD = /:.*@/s;

/** A name or an IPv4 address, with a port or a VNC display. */
const PLAIN_HOST = /^[^\s:@]+(?:::?\d{1,5})?$/;
const IPV6_HOST = /^(?=(?:[^:]*:){2})\[?[\da-f:.]+(?:%[\w.-]+)?\]?(?::\d{1,5})?$/i;

function parseUrl(text: string): URL | null {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** The host of a web address as it was typed, with a port that is not the usual one. The path, the query and any login in it stay out. */
function webHost(address: string): string | null {
  const text = HAS_SCHEME.test(address) ? address : `https://${address}`;
  const url = parseUrl(text);
  const parts = PARTS.exec(text);
  if (!url?.host || !parts) return null;
  const [, authority, rest] = parts;
  // The parser ends the host at the first / ? or #. In a password typed as it is, that is in the middle of the login.
  if (rest.includes("@") && LOGIN_WITH_PASSWORD.test(authority + rest)) return null;
  const host = authority.slice(authority.lastIndexOf("@") + 1).replace(/:\d*$/, "");
  return `${host.toLowerCase()}${url.port && `:${url.port}`}`;
}

/** The host of a connection. A login typed in front of it stays out, and what does not read as a host is not shown at all. */
function connectionHost(typed: string): string | null {
  if (LOGIN_WITH_PASSWORD.test(typed)) return null;
  const host = typed.slice(typed.lastIndexOf("@") + 1);
  return PLAIN_HOST.test(host) || IPV6_HOST.test(host) ? host : null;
}

/** What stands quietly beside an entry's name: its host, or a login's user name. Null when there is nothing to say. */
export function entryAddress(entry: Pick<EntryMeta, "entry_type" | "host" | "username">): string | null {
  const host = entry.host?.trim() ?? "";
  switch (entry.entry_type) {
    case "ssh":
    case "rdp":
    case "vnc":
      return connectionHost(host);
    case "web":
      return host ? webHost(host) : null;
    case "credential":
      return entry.username?.trim() || null;
    default:
      return null;
  }
}
