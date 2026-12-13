// The answer to the helper's CERT_VERIFY: trust only what the connection's trust check trusts. This device's
// trusted servers decide, not FreeRDP's own certificate store, which the helper never writes.

import type { IdentityCheck } from '../../host-trust/host-trust.js';
import { rdpCertificateIdentity } from '../../host-trust/server-identity.js';
import { parseHelperCertRequest } from './helper-protocol.js';

export interface CertAnswer {
  /** The id the helper waits on; null when the frame had none, so no answer can reach it. */
  id: number | null;
  accept: boolean;
  /** Why the certificate was not trusted; shown instead of the helper's TLS error. */
  refusal: string | null;
}

export async function answerHelperCertificate(payload: Buffer, check: IdentityCheck | undefined, stopped: AbortSignal): Promise<CertAnswer> {
  const request = parseHelperCertRequest(payload);
  if (!request) return { id: null, accept: false, refusal: 'The RDP helper sent a certificate question Conduit could not read, so it did not connect.' };
  const place = `${request.host}:${request.port}`;
  const refuse = (refusal: string): CertAnswer => ({ id: request.id, accept: false, refusal });

  const identity = rdpCertificateIdentity(request);
  if (!identity) return refuse(`The certificate of ${place} could not be read, so Conduit did not connect.`);
  if (!check) return refuse(`Conduit could not check the certificate of ${place}, so it did not connect.`);
  try {
    const verdict = await check(identity, stopped);
    return verdict.trusted ? { id: request.id, accept: true, refusal: null } : refuse(verdict.message);
  } catch (e) {
    console.error('[FreeRDP] Certificate check failed:', e);
    return refuse(`Conduit could not check the certificate of ${place}, so it did not connect.`);
  }
}
