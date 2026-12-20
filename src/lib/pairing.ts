/** Mirrors PairingWindowView in electron/services/pairing/pairing-service.ts and the channels in electron/ipc/pairing.ts. */

export const PAIRING_CHANGED_EVENT = "pairing:changed";

export type PairingView =
  | { readonly phase: "idle" }
  | { readonly phase: "starting" }
  | { readonly phase: "showing"; readonly qrSvg: string; readonly expiresAt: number }
  | { readonly phase: "comparing"; readonly code: string; readonly remoteName: string | null; readonly hostConfirmed: boolean }
  | { readonly phase: "saving" }
  | { readonly phase: "paired"; readonly remoteName: string | null }
  | { readonly phase: "failed"; readonly reason: string; readonly message: string };

const PHASES: ReadonlySet<string> = new Set(["idle", "starting", "showing", "comparing", "saving", "paired", "failed"]);

export function asPairingView(value: unknown): PairingView | null {
  const phase = (value as { phase?: unknown } | null)?.phase;
  return typeof phase === "string" && PHASES.has(phase) ? (value as PairingView) : null;
}

export function timeLeft(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
