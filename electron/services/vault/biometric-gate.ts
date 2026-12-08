/** The OS side of biometric unlock: Touch ID on macOS, Windows Hello on Windows. */
export interface BiometricGate {
  /** The OS prompt can be shown here. Never throws. */
  available(): Promise<boolean>;
  /**
   * One OS prompt, answered `success`, `cancelled` or `error:<message>`; rejects when the prompt
   * could not run at all. Only `success` confirms the person.
   */
  prompt(reason: string): Promise<string>;
}

/** What the OS prompt is called on this platform, for the words around it. */
export function biometricName(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'Windows Hello' : 'Touch ID';
}
