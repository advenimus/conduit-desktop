// A certificate the user accepted counts only for the host it was shown for, and only that exact certificate.

export interface CertException {
  readonly host: string;
  readonly fingerprint: string;
}

export function certExceptionFor(url: string, fingerprint: string): CertException | null {
  if (!fingerprint) return null;
  try {
    const { host } = new URL(url);
    return host ? { host, fingerprint } : null;
  } catch {
    return null;
  }
}

export function acceptedCertificate(accepted: readonly CertException[], url: string, fingerprint: string): boolean {
  const seen = certExceptionFor(url, fingerprint);
  return seen !== null && accepted.some((a) => a.host === seen.host && a.fingerprint === seen.fingerprint);
}
