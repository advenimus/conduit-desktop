// A local SSH server that accepts any login and records what is typed into its shell, so a scenario
// can check exactly what reached a server without touching a real machine.

import { createRequire } from 'node:module';
import { newHostKey } from './ssh-host-key.mjs';

const require = createRequire(import.meta.url);

/** Starts the server on 127.0.0.1 with a free port. Returns {port, received(), dropClients(), close()}. */
export async function startRecordingSsh() {
  const { Server } = require('ssh2');
  const hostKey = newHostKey();
  let received = '';
  const clients = new Set();
  const server = new Server({ hostKeys: [hostKey] }, (client) => {
    clients.add(client);
    client.on('close', () => clients.delete(client));
    client.on('authentication', (auth) => auth.accept());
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
  return {
    port: server.address().port,
    received: () => received,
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
