// A throwaway self-signed certificate for a local https page server, made by openssl for each run.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Returns {key, cert} (PEM) for 127.0.0.1. The files openssl writes are gone when this returns. */
export function selfSignedCert(run) {
  const dir = fs.mkdtempSync(path.join(run.tmpRoot, 'tls-'));
  const keyFile = path.join(dir, 'key.pem');
  const certFile = path.join(dir, 'cert.pem');
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=127.0.0.1', '-keyout', keyFile, '-out', certFile], {
      stdio: 'pipe',
      timeout: 15_000,
    });
    return { key: fs.readFileSync(keyFile, 'utf8'), cert: fs.readFileSync(certFile, 'utf8') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
