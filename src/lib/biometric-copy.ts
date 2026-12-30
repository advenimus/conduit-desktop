/** Words for the system prompt that opens a vault: Touch ID on macOS, Windows Hello on Windows. */

export type BiometricPlatform = "darwin" | "win32";

export interface QuickUnlockCopy {
  readonly name: string;
  readonly unavailable: string;
  readonly unavailableHint: string;
  readonly enabledHint: string;
  readonly disabledHint: string;
  readonly storageNote: string;
  readonly setupOffer: string;
}

const COPY: Readonly<Record<BiometricPlatform, QuickUnlockCopy>> = {
  darwin: {
    name: "Touch ID",
    unavailable: "Touch ID is not available on this Mac.",
    unavailableHint: "Requires a Mac with Touch ID or an Apple Watch paired for unlock.",
    enabledHint: "Unlock this vault with Touch ID or Apple Watch.",
    disabledHint: "Use Touch ID or Apple Watch to unlock this vault.",
    storageNote:
      "Your master password is stored encrypted in the system keychain. Touch ID or Apple Watch authentication is required to access it. You can always use your master password as a fallback.",
    setupOffer: "Unlock this vault faster next time with Touch ID, Apple Watch, or your system password.",
  },
  win32: {
    name: "Windows Hello",
    unavailable: "Windows Hello is not available on this computer.",
    unavailableHint: "Requires Windows 11 with Windows Hello set up (face, fingerprint or PIN).",
    enabledHint: "Unlock this vault with Windows Hello.",
    disabledHint: "Use Windows Hello to unlock this vault.",
    storageNote:
      "Your master password is stored encrypted by Windows for your account. Windows Hello is required to access it. You can always use your master password as a fallback.",
    setupOffer: "Unlock this vault faster next time with Windows Hello: your face, fingerprint or PIN.",
  },
};

function currentPlatform(): string | undefined {
  return typeof window !== "undefined" ? window.electron?.platform : undefined;
}

/** The Quick Unlock words for this platform; null where there is no system prompt (Linux). */
export function quickUnlockCopy(platform: string | undefined = currentPlatform()): QuickUnlockCopy | null {
  return platform === "darwin" || platform === "win32" ? COPY[platform] : null;
}

/** What the system prompt is called here; Touch ID where the platform is not known. */
export function biometricName(platform: string | undefined = currentPlatform()): string {
  return platform === "win32" ? COPY.win32.name : COPY.darwin.name;
}
