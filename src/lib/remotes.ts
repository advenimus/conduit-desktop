/** Mirrors RemoteRow in electron/services/remote/remotes.ts and the channels in electron/ipc/remotes.ts. */

export const REMOTES_CHANGED_EVENT = "remotes:changed";

export interface Remote {
  readonly id: string;
  readonly hostId: string;
  readonly hostName: string | null;
  readonly remoteName: string | null;
  readonly pairedAt: number;
  readonly lastUsedAt: number | null;
  readonly thisHost: boolean;
}

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

function isRemote(value: unknown): value is Remote {
  const r = value as Partial<Record<keyof Remote, unknown>> | null;
  return (
    typeof r?.id === "string" &&
    typeof r.hostId === "string" &&
    typeof r.pairedAt === "number" &&
    typeof r.thisHost === "boolean" &&
    (r.lastUsedAt === null || typeof r.lastUsedAt === "number") &&
    (r.remoteName === null || typeof r.remoteName === "string") &&
    (r.hostName === null || typeof r.hostName === "string")
  );
}

export function asRemotes(value: unknown): Remote[] {
  const list = (value as { remotes?: unknown } | null)?.remotes;
  return Array.isArray(list) ? list.filter(isRemote) : [];
}

export const remoteName = (r: Remote): string => r.remoteName ?? "A phone";
export const hostName = (r: Remote): string => r.hostName ?? "another computer";

const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

/** When it was last used. The host writes it at most once an hour, so nothing finer is claimed. */
export function lastUsedLabel(lastUsedAt: number | null, now: number): string {
  if (lastUsedAt === null) return "Not used yet";
  const ago = Math.max(0, now - lastUsedAt);
  if (ago < HOUR_MS) return "Last used within the hour";
  if (ago < DAY_MS) return `Last used ${plural(Math.floor(ago / HOUR_MS), "hour")} ago`;
  if (ago < WEEK_MS) return `Last used ${plural(Math.floor(ago / DAY_MS), "day")} ago`;
  return `Last used ${day(lastUsedAt)}`;
}

export function remoteDetail(r: Remote, now: number): string {
  const where = r.thisHost ? "" : `On ${hostName(r)}. `;
  return `${where}Paired ${day(r.pairedAt)}. ${lastUsedLabel(r.lastUsedAt, now)}.`;
}
