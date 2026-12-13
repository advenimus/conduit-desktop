// A local SSH server that accepts any login and records what is typed into its shell, so a scenario
// can check exactly what reached a server without touching a real machine.

import { createRequire } from 'node:module';
import { hostKeyIdentity, newHostKey } from './ssh-host-key.mjs';
import { trustServer } from './known-hosts.mjs';

const require = createRequire(import.meta.url);

/**
 * Starts the server on 127.0.0.1 with a free port. With `passwordOnly` it accepts only a password
 * sign-in. Returns {port, fingerprint, trustOn(device), received(), logins(), dropClients(), close()}.
 */
export async function startRecordingSsh({ passwordOnly = false } = {}) {
  const { Server } = require('ssh2');
  const hostKey = newHostKey();
  let received = '';
  const logins = [];
  const clients = new Set();
  const server = new Server({ hostKeys: [hostKey] }, (client) => {
    clients.add(client);
    client.on('close', () => clients.delete(client));
    client.on('authentication', (auth) => {
      if (auth.method === 'password') logins.push({ username: auth.username, password: auth.password });
      // With passwordOnly the client must send its password, so a scenario can see which one it used.
      if (passwordOnly && auth.method !== 'password') auth.reject(['password']);
      else auth.accept();
    });
    client.on('error', () => {});
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept();
        session.on('pty', (acceptPty) => acceptPty());
        session.on('window-change', (acceptResize) => acceptResize?.());
        session.on('shell', (acceptShell) => {
          const stream = acceptShell();
          stream.write('$ ');
          stream.on('data', (data) => {
            received += String(data);
          });
        });
      });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const identity = hostKeyIdentity(hostKey);
  return {
    port,
    fingerprint: identity.fingerprint,
    /** Trusts this server's host key on the device, so connecting to 127.0.0.1:port asks nothing. */
    trustOn: (device) => trustServer(device, { port, ...identity }),
    received: () => received,
    /** The username and password of each password sign-in, in order. */
    logins: () => [...logins],
    /** Ends every connection from the server's side, as a server that goes away does; it keeps listening. */
    dropClients: () => {
      for (const c of clients) c.end();
    },
    close: () =>
      new Promise((resolve) => {
        for (const c of clients) c.end();
        server.close(() => resolve());
      }),
  };
}
