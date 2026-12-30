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

/** Chromium keeps the numbers from -299 to -200 for certificate errors. */
const isCertificateError = (code: number): boolean => code <= -200 && code >= -299;

export function sameCertificate(a: CertException | null, b: CertException | null): boolean {
  return a !== null && b !== null && a.host === b.host && a.fingerprint === b.fingerprint;
}

export function acceptedCertificate(accepted: readonly CertException[], url: string, fingerprint: string): boolean {
  const seen = certExceptionFor(url, fingerprint);
  return accepted.some((a) => sameCertificate(a, seen));
}

/** Whether a load of `url` failed because of the certificate `shown` in the warning. */
export function failedOnShownCertificate(shown: CertException | null, url: string, code: number): boolean {
  return shown !== null && isCertificateError(code) && URL.canParse(url) && new URL(url).host === shown.host;
}
