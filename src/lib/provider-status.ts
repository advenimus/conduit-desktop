// The provider install and sign-in status the main process reports (provider_status). Mirrors
// electron/services/ai/providers/provider-check.ts, which the renderer cannot import.

export type InstallJudgement = "tested" | "too-old" | "newer" | "unknown" | "missing";

export type ProviderSignIn =
  | { state: "signed-in"; method: "subscription" | "api-key" | "cloud" | "other" }
  | { state: "signed-out" }
  | { state: "unknown" };

export interface ProviderStatus {
  program: "claude" | "codex";
  name: string;
  path: string | null;
  version: string | null;
  testedVersion: string;
  judgement: InstallJudgement;
  signIn: ProviderSignIn;
  signInLabel: string;
  help: string | null;
  chatStart: { allowed: true; note?: string } | { allowed: false; message: string };
}

export function versionLine(status: ProviderStatus): string {
  switch (status.judgement) {
    case "missing":
      return "Not installed";
    case "tested":
      return `Version ${status.version}, tested`;
    case "newer":
      return `Version ${status.version}, newer than the tested ${status.testedVersion}`;
    case "too-old":
      return `Version ${status.version}, needs ${status.testedVersion} or newer`;
    case "unknown":
      return "Version could not be read";
  }
}

export function signInLine(status: ProviderStatus): string | null {
  if (status.judgement === "missing" || status.judgement === "too-old") return null;
  return status.signIn.state === "signed-in" ? `Signed in with ${status.signInLabel}` : status.signInLabel;
}

/** Ready: a chat can start, on a tested version, signed in. */
export function isReady(status: ProviderStatus): boolean {
  return status.chatStart.allowed && status.judgement !== "newer" && status.judgement !== "unknown" && status.signIn.state === "signed-in";
}
