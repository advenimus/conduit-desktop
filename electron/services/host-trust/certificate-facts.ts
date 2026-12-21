// What an RDP certificate says about itself, for the person deciding whether to trust it. None of it is proof:
// only the fingerprint is. Pure of Electron and Node, so the window can import the words.

export type CertificateProblem = 'other_name' | 'expired' | 'not_yet_valid';

export interface CertificateFacts {
  /** The issuer's name; the certificate's own when it signed itself. */
  issuer: string;
  self_signed: boolean;
  /** ISO dates. */
  valid_from: string;
  valid_to: string;
  problems: CertificateProblem[];
}

export function certificateProblemText(problem: CertificateProblem, host: string): string {
  switch (problem) {
    case 'other_name':
      return `It was issued to a name other than ${host}. That is common when you connect by IP address or a short name.`;
    case 'expired':
      return 'It has expired.';
    case 'not_yet_valid':
      return 'It is not valid yet. Check the clock on this device and on the server.';
  }
}

export function issuerText(facts: Pick<CertificateFacts, 'issuer' | 'self_signed'>): string {
  return facts.self_signed ? 'Itself (self-signed)' : facts.issuer || '(none)';
}
