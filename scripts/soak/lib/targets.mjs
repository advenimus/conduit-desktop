// What the soak's sessions connect to, all on this Mac: two local web pages that count ten times a
// second, the live harness's recording SSH server, and its TigerVNC container on OrbStack.

import fs from 'node:fs';
import http from 'node:http';
import { startRecordingSsh } from '../../verify/lib/recording-ssh.mjs';
import { startTigerVnc } from '../../verify/lib/vnc-server.mjs';

const PAGE = (color, label) => '<!doctype html><title>Soak counter</title>'
  + `<body style="margin:0;background:${color};color:#fff;font:48px sans-serif"><div>${label}</div><div id="n">0</div>`
  + '<script>let n=0;setInterval(()=>{n++;document.getElementById("n").textContent=String(n)},100)</script></body>';

export async function startPages() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(req.url.startsWith('/b') ? PAGE('#3a3f8f', 'page B') : PAGE('#1d6b3a', 'page A'));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { a: `${base}/a`, b: `${base}/b`, close: () => new Promise((resolve) => server.close(resolve)) };
}

export function startSsh() {
  return startRecordingSsh({ passwordOnly: true });
}

/** The harness's VNC server needs a scenario context; this is the part it uses. */
function vncContext(logFile, onClose) {
  return {
    run: { logPath: () => logFile },
    onClose,
    async waitFor(predicate, { timeoutMs = 30_000, intervalMs = 500, label = 'condition' } = {}) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await predicate().catch(() => false)) return true;
        await new Promise((r) => setTimeout(r, intervalMs));
      }
      throw new Error(`${label}: not within ${timeoutMs / 1000} s`);
    },
  };
}

/** TigerVNC in a container; `onClose(label, fn)` registers its removal. */
export function startVnc({ password, logFile, onClose }) {
  fs.writeFileSync(logFile, '', { flag: 'a' });
  return startTigerVnc(vncContext(logFile, onClose), { password });
}
