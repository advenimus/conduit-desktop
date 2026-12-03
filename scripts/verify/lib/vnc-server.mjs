// A real Linux VNC server for live checks: TigerVNC's Xvnc in an Alpine container on OrbStack (never
// Docker Desktop), with its default login types (TLSVnc and VncAuth) and a test-only password. The port
// is bound to 127.0.0.1 only. `xev` logs every key and button the desktop receives, so input is checked
// on the server side. The container and its image are removed when the scenario ends.

import crypto from 'node:crypto';
import { runCommand } from './proc.mjs';

const DOCKER = ['--context', 'orbstack'];
const IMAGE = 'conduit-verify-tigervnc:local';
export const VNC_SIZE = { width: 800, height: 600 };

const DOCKERFILE = `FROM alpine:latest
RUN apk add --no-cache tigervnc xev
`;

// The password comes in through the environment, never on a command line the process list shows.
const INPUT_LOG = '/tmp/input.log';
const START = 'printf "%s\\n" "$VNC_PW" | vncpasswd -f > /tmp/pw && chmod 600 /tmp/pw && '
  + `{ Xvnc :0 -geometry ${VNC_SIZE.width}x${VNC_SIZE.height} -depth 24 -rfbport 5900 -PasswordFile /tmp/pw -AlwaysShared & } && X=$! && `
  + 'until [ -e /tmp/.X11-unix/X0 ]; do sleep 0.1; done && '
  + `{ DISPLAY=:0 xev -root -event keyboard -event button > ${INPUT_LOG} 2>&1 & } && wait $X`;

/** Keys pressed and buttons pressed on the desktop, in order, from xev's log. */
export function parseInput(log) {
  const keys = [];
  const buttons = [];
  const lines = log.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('KeyPress event')) {
      const m = /keysym 0x([0-9a-f]+)/.exec(lines[i + 2] ?? '');
      if (m) keys.push(parseInt(m[1], 16));
    } else if (lines[i].startsWith('ButtonPress event')) {
      const at = /root:\((\d+),(\d+)\)/.exec(lines[i + 1] ?? '');
      const button = /button (\d+)/.exec(lines[i + 2] ?? '');
      if (button) buttons.push({ button: Number(button[1]), x: at ? Number(at[1]) : null, y: at ? Number(at[2]) : null });
    }
  }
  return { keys, buttons };
}

function docker(ctx, args, opts = {}) {
  return runCommand('docker', [...DOCKER, ...args], { label: 'docker', logFile: ctx.run.logPath('vnc-server.log'), ...opts });
}

/** Starts the server; returns {host, port, name, stop()}. Removed at scenario end whatever happens. */
export async function startTigerVnc(ctx, { password }) {
  const name = `conduit-verify-vnc-${crypto.randomBytes(4).toString('hex')}`;
  await docker(ctx, ['build', '-q', '-t', IMAGE, '-'], { input: DOCKERFILE, timeoutMs: 300_000 });
  ctx.onClose(`VNC server image ${IMAGE}`, () => docker(ctx, ['image', 'rm', '-f', IMAGE], { allowFailure: true }));
  ctx.onClose(`VNC server container ${name}`, () => docker(ctx, ['rm', '-f', name], { allowFailure: true }));
  await docker(ctx, ['run', '-d', '--name', name, '-e', 'VNC_PW', '-p', '127.0.0.1::5900', IMAGE, 'sh', '-c', START], {
    env: { ...process.env, VNC_PW: password },
  });
  const { stdout } = await docker(ctx, ['port', name, '5900/tcp']);
  const port = Number(/:(\d+)\s*$/m.exec(stdout.trim())?.[1]);
  if (!port) throw new Error(`no host port for the VNC server: ${stdout}`);
  await ctx.waitFor(async () => {
    // Xvnc logs to stderr.
    const { stdout, stderr } = await docker(ctx, ['logs', name], { allowFailure: true });
    return /Listening for VNC connections/.test(stdout + stderr);
  }, { timeoutMs: 30_000, intervalMs: 500, label: 'Xvnc listens' });
  return {
    host: '127.0.0.1',
    port,
    name,
    /** Every key and button press the desktop has received so far. */
    input: async () => parseInput((await docker(ctx, ['exec', name, 'cat', INPUT_LOG])).stdout),
    /** The server goes away: the container stops. */
    stop: () => docker(ctx, ['kill', name], { allowFailure: true }),
  };
}
