// The provider install and sign-in status the main process reports (provider_status). Mirrors
// electron/services/ai/providers/provider-check.ts, which the renderer cannot import.

export type InstallJudgement = "tested" | "too-old" | "newer" | "unknown" | "missing";

export type ProviderSignIn =
  | { state: "signed-in"; method: "subscription" | "api-key" | "cloud" | "other" }
  | { state: "signed-out" }
  | { state: "not-checked" }
  | { state: "unknown" };

export interface ProviderStatus {
  program: "claude" | "codex";
  name: string;
  path: string | null;
  version: string | null;
  testedVersion: string;
  oldestVersion: string;
  judgement: InstallJudgement;
  signIn: ProviderSignIn;
  signInLabel: string;
  help: string | null;
  ownKeyHelp: string | null;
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
      return `Version ${status.version}, needs ${status.oldestVersion} or newer`;
    case "unknown":
      return "Version could not be read";
  }
}

export function signInLine(status: ProviderStatus): string | null {
  if (status.judgement === "missing" || status.judgement === "too-old") return null;
  if (status.signIn.state === "not-checked") return "Sign-in not checked yet";
  return status.signIn.state === "signed-in" ? `Signed in with ${status.signInLabel}` : status.signInLabel;
}

/** Ready: a chat can start on a tested version, and the program is signed in or not asked yet. */
export function isReady(status: ProviderStatus): boolean {
  const signedIn = status.signIn.state === "signed-in" || status.signIn.state === "not-checked";
  return status.chatStart.allowed && status.judgement === "tested" && signedIn;
}

/** The first thing the user reads about a provider: whether it works, and the one thing to do when it does not. */
export function headline(status: ProviderStatus): { text: string; tone: "ok" | "warn" | "bad" } {
  if (status.judgement === "missing") return { text: "Not installed", tone: "bad" };
  if (status.judgement === "too-old") return { text: "Needs an update", tone: "bad" };
  if (!status.chatStart.allowed) return { text: "Needs attention", tone: "bad" };
  if (status.signIn.state === "signed-out") return { text: "Needs attention: sign in", tone: "warn" };
  return { text: "Ready", tone: "ok" };
}
