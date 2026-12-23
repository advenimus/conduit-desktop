// Local web pages a scenario opens in the app's browser, served on 127.0.0.1 from the runner.

import http from 'node:http';

/**
 * Serves `handler` on a free 127.0.0.1 port until `stop()` or the run's cleanup.
 * Returns {url (no trailing slash), port, stop}.
 */
export async function startPageServer(run, label, handler) {
  const server = http.createServer(handler);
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
  return { url: `http://127.0.0.1:${port}`, port, stop };
}

/** A handler that answers every request with `html`. */
export function htmlPage(html, contentType = 'text/html') {
  return (_req, res) => {
    res.writeHead(200, { 'content-type': contentType });
    res.end(html);
  };
}
