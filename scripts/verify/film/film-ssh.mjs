// web-01 for the launch film: a local SSH server whose shell is a real bash (so terminal_execute's
// markers, echo and exit codes behave as on a real host) that knows only the film's commands. Every
// command it can run is a shell function printing fixed text; the shell is restricted (no paths with a
// slash, no output redirection, PATH fixed to a folder holding only `sleep`), so nothing on this Mac is
// read or changed. The login needs the random password the harness puts on the web-01 entry.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { hostKeyIdentity, newHostKey } from '../lib/ssh-host-key.mjs';
import { trustServer } from '../lib/known-hosts.mjs';

const require = createRequire(import.meta.url);
const BASH = fs.existsSync('/opt/homebrew/bin/bash') ? '/opt/homebrew/bin/bash' : '/bin/bash';

const RC = String.raw`
unset HISTFILE
PS1='\[\e[1;32m\]deploy@web-01\[\e[0m\]:\[\e[1;34m\]~\[\e[0m\]$ '
cleaned=0
sudo() { "$@"; }
pass() { local l; while IFS= read -r l; do printf '%s\n' "$l"; done; }
sort() { pass; }
head() { pass; }
tail() { pass; }
wc() { local l; while IFS= read -r l; do :; done; printf '162\n'; }
df() {
  printf 'Filesystem      Size  Used Avail Use%% Mounted on\n'
  if [ "$cleaned" = 1 ]; then printf '/dev/sda1        58G   37G   21G  64%% /\n'
  else printf '/dev/sda1        58G   55G  2.9G  96%% /\n'; fi
}
du() {
  sleep 1.4
  printf '18G\t/var/log/app\n1.1G\t/var/log/journal\n212M\t/var/log/nginx\n46M\t/var/log/syslog.1\n'
}
uptime() { printf ' 09:41:07 up 41 days,  3:12,  1 user,  load average: 0.38, 0.41, 0.36\n'; }
ls() {
  printf -- '-rw-r----- 1 app adm 103M Dec 16 00:00 app.log-20261216.gz\n'
  printf -- '-rw-r----- 1 app adm 108M Dec 17 00:00 app.log-20261217.gz\n'
  printf -- '-rw-r----- 1 app adm 111M Dec 18 00:00 app.log-20261218.gz\n'
  printf -- '-rw-r----- 1 app adm 247M Dec 19 09:38 app.log\n'
}
find() { sleep 1.8; local i; for i in $(seq_ 162); do printf '/var/log/app/app.log-%s.gz\n' "$i"; done; }
seq_() { local i=1; while [ $i -le $1 ]; do printf '%s ' $i; i=$((i+1)); done; }
journalctl() {
  local f
  for f in 1a7f 1b02 1b8c 1c11; do
    sleep 0.3
    printf 'Deleted archived journal system@2f6c0e%s-00000000000%s.journal (224.0M).\n' "$f" "$f"
  done
  printf 'Vacuuming done, freed 896.0M of archived journals from /var/log/journal.\n'
  cleaned=1
}
sleep 0.8
printf 'Welcome to Ubuntu 24.04.2 LTS\n\n'
printf '  System load:   0.38\n'
printf '  Usage of /:    95.9%% of 57.9GB\n'
printf '  Memory usage:  41%%\n'
printf '  Processes:     131\n\n'
printf 'Last login: Thu Dec 18 16:02 from 10.0.10.2\n'
`;

/** Starts web-01 on 127.0.0.1 with a free port. Returns {port, login (the entry's username and password), trustOn(device), close}. */
export async function startFilmSsh(run) {
  const { Server } = require('ssh2');
  const pty = require('node-pty');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'film-web01-'));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  fs.symlinkSync('/bin/sleep', path.join(bin, 'sleep'));
  const rc = path.join(home, 'rc');
  fs.writeFileSync(rc, RC);
  const password = crypto.randomBytes(18).toString('base64url');
  const hostKey = newHostKey();
  const shells = new Set();
  const server = new Server({ hostKeys: [hostKey] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.username === 'deploy' && ctx.password === password) ctx.accept();
      else ctx.reject(['password']);
    });
    client.on('error', () => {});
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept();
        let size = { cols: 100, rows: 30 };
        let shell = null;
        session.on('pty', (acceptPty, _reject, info) => {
          size = { cols: info.cols || 100, rows: info.rows || 30 };
          acceptPty?.();
        });
        session.on('window-change', (acceptResize, _reject, info) => {
          acceptResize?.();
          if (shell && info.cols && info.rows) shell.resize(info.cols, info.rows);
        });
        session.on('shell', (acceptShell) => {
          const stream = acceptShell();
          shell = pty.spawn(BASH, ['--noprofile', '--rcfile', rc, '-r', '-i'], {
            name: 'xterm-256color',
            ...size,
            cwd: home,
            env: { HOME: home, PATH: bin, TERM: 'xterm-256color', LANG: 'en_US.UTF-8', BASH_SILENCE_DEPRECATION_WARNING: '1' },
          });
          shells.add(shell);
          shell.onData((d) => stream.write(d));
          shell.onExit(() => {
            shells.delete(shell);
            stream.exit(0);
            stream.end();
          });
          stream.on('data', (d) => shell.write(d.toString('utf8')));
          stream.on('close', () => shell.kill());
        });
      });
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const close = run.onCleanup('stop film web-01', async () => {
    for (const s of shells) s.kill();
    await new Promise((resolve) => server.close(() => resolve()));
    fs.rmSync(home, { recursive: true, force: true });
  });
  const port = server.address().port;
  return { port, login: { username: 'deploy', password }, trustOn: (device) => trustServer(device, { port, ...hostKeyIdentity(hostKey) }), close };
}
