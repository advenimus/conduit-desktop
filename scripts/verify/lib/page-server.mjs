// Local web pages a scenario opens in the app's browser, served on 127.0.0.1 from the runner.

import http from 'node:http';
import https from 'node:https';

/**
 * Serves `handler` on a free 127.0.0.1 port until `stop()` or the run's cleanup. With `tls`
 * ({key, cert}, see self-signed-cert.mjs) it serves https.
 * Returns {url (no trailing slash), port, stop}.
 */
export async function startPageServer(run, label, handler, { tls } = {}) {
  const server = tls ? https.createServer(tls, handler) : http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  const stop = run.onCleanup(label, () => new Promise((resolve) => {
    server.close(() => resolve());
    // close() leaves open a connection that has not sent a request yet, such as one the browser
    // opened ahead of need, and stops the timer that would expire it, so it would wait on the browser.
    server.closeAllConnections();
  }));
  return { url: `${tls ? 'https' : 'http'}://127.0.0.1:${port}`, port, stop };
}

/** A handler that answers every request with `html`. */
export function htmlPage(html, contentType = 'text/html') {
  return (_req, res) => {
    res.writeHead(200, { 'content-type': contentType });
    res.end(html);
  };
}
