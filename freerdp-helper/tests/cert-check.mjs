// Runs the built helper against a throwaway server and checks that every certificate is asked about, and that
// nothing but RDP's opening request (which names the user, never the password) is sent before the answer is yes.
// Needs `openssl` on the PATH.
//
//   node cert-check.mjs <path to conduit-freerdp>
import net from 'node:net';
import tls from 'node:tls';
import { execFileSync, spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const MSG_CERT_VERIFY = 0x0e;
const MSG_ERROR = 0xff;
const CASE_TIMEOUT_MS = 20_000;
const ANSWER_DELAY_MS = 1_000;
const LISTEN_AFTER_ANSWER_MS = 1_500;

const PASSWORD = 'not-to-be-sent';
const PROTOCOL = { RDP: 0, TLS: 1, NLA: 2 };

if (!process.argv[2]) {
  console.error('Usage: node cert-check.mjs <path to conduit-freerdp>');
  process.exit(2);
}
const helper = resolve(process.argv[2]);
const dir = mkdtempSync(join(tmpdir(), 'conduit-cert-check-'));

function openssl(...args) {
  execFileSync('openssl', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
}

function makeCertificates() {
  const newKey = ['-newkey', 'rsa:2048', '-nodes', '-sha256'];
  // An own config file, so the check does not depend on the one the machine's openssl was built with.
  writeFileSync(join(dir, 'req.cnf'), '[req]\ndistinguished_name=dn\n[dn]\n[ca]\nbasicConstraints=critical,CA:TRUE\n[server]\nsubjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n');
  const config = ['-config', 'req.cnf'];
  openssl('req', '-x509', ...newKey, ...config, '-extensions', 'server', '-days', '2', '-keyout', 'self.key', '-out', 'self.pem', '-subj', '/CN=localhost');
  openssl('req', '-x509', ...newKey, ...config, '-extensions', 'ca', '-days', '2', '-keyout', 'ca.key', '-out', 'ca.pem', '-subj', '/CN=Cert Check CA');
  openssl('req', ...newKey, ...config, '-keyout', 'signed.key', '-out', 'signed.csr', '-subj', '/CN=localhost');
  openssl('x509', '-req', '-in', 'signed.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-set_serial', '1', '-days', '2', '-sha256', '-extfile', 'req.cnf', '-extensions', 'server', '-out', 'signed.pem');
  // The server sends its whole chain, and the question must still be about its own certificate.
  appendFileSync(join(dir, 'signed.pem'), readFileSync(join(dir, 'ca.pem')));
}

/** The server's answer to the RDP connection request: the security protocol it picked. */
function connectionConfirm(selected) {
  const packet = Buffer.from([3, 0, 0, 19, 14, 0xd0, 0, 0, 0x12, 0x34, 0, 2, 0, 8, 0, 0, 0, 0, 0]);
  packet.writeUInt32LE(selected, 15);
  return packet;
}

function startServer(certificate, selected, seen, openings) {
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', (opening) => {
      openings.push(opening);
      socket.write(connectionConfirm(selected));
      if (selected === PROTOCOL.RDP) {
        socket.on('data', (data) => seen.push({ at: Date.now(), bytes: data.length }));
        return;
      }
      const secure = new tls.TLSSocket(socket, {
        isServer: true,
        key: readFileSync(join(dir, `${certificate}.key`)),
        cert: readFileSync(join(dir, `${certificate}.pem`)),
      });
      secure.on('error', () => {});
      secure.on('data', (data) => seen.push({ at: Date.now(), bytes: data.length }));
    });
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

async function connect({ certificate, selected, nla, answer, configDir, trustCa }) {
  const seen = [];
  const openings = [];
  const questions = [];
  let answeredAt = null;
  let error = null;
  let timedOut = false;
  const server = await startServer(certificate, selected, seen, openings);
  const { port } = server.address();
  const child = spawn(helper, [], {
    env: {
      ...process.env,
      OPENSSL_MODULES: join(dirname(helper), 'ossl-modules'),
      ...(trustCa ? { SSL_CERT_FILE: join(dir, 'ca.pem') } : {}),
    },
  });
  child.stdin.on('error', () => {});
  child.stderr.resume();

  const reply = (question) => {
    if (answer === 'close') {
      child.stdin.end();
      return;
    }
    answeredAt = Date.now();
    child.stdin.write(`${JSON.stringify({ type: 'cert_response', id: question.id, accept: answer === 'yes' })}\n`);
    if (answer === 'yes') setTimeout(() => child.kill('SIGKILL'), LISTEN_AFTER_ANSWER_MS);
  };

  await new Promise((done, fail) => {
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, CASE_TIMEOUT_MS);
    child.on('error', fail);
    child.on('close', () => {
      clearTimeout(timer);
      done();
    });
    let buffer = Buffer.alloc(0);
    child.stdout.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 8 && buffer.length >= 8 + buffer.readUInt32LE(4)) {
        const type = buffer.readUInt32LE(0);
        const payload = buffer.subarray(8, 8 + buffer.readUInt32LE(4));
        buffer = buffer.subarray(8 + payload.length);
        if (type === MSG_CERT_VERIFY) {
          const question = JSON.parse(payload);
          questions.push(question);
          setTimeout(() => reply(question), ANSWER_DELAY_MS);
        } else if (type === MSG_ERROR) {
          error = JSON.parse(payload).message;
          setTimeout(() => child.kill('SIGKILL'), 200);
        }
      }
    });
    const config = { host: 'localhost', port, username: 'someone', password: PASSWORD, domain: '', width: 800, height: 600, enableNla: nla, drives: [], configDir };
    child.stdin.write(`${JSON.stringify({ type: 'connect', config })}\n`);
  });
  server.close();

  const early = seen.filter((s) => answeredAt === null || s.at < answeredAt);
  const count = (list) => list.reduce((sum, s) => sum + s.bytes, 0);
  return { port, openings, questions, error, timedOut, bytes: count(seen), earlyBytes: count(early) };
}

const freshConfigDir = () => mkdtempSync(join(dir, 'freerdp-'));

function askedOnceAbout(certificate) {
  const shown = new X509Certificate(readFileSync(join(dir, `${certificate}.pem`))).fingerprint256;
  return (r) => {
    if (r.questions.length !== 1) return `asked ${r.questions.length} times, not once`;
    const { host, port, hop, pem } = r.questions[0];
    if (host !== 'localhost' || port !== r.port || hop !== 'target') return `asked about ${hop} ${host}:${port}`;
    return new X509Certificate(pem).fingerprint256 === shown ? null : 'asked about another certificate';
  };
}
const CONNECTION_REQUEST = 0xe0;
/** One whole X.224 connection request and nothing after it: the frame and the packet both end where the data does. */
function opensPlainly(r) {
  const bad = r.openings.find((d) => d.length < 7 || d[0] !== 3 || d.readUInt16BE(2) !== d.length || d[4] !== d.length - 5 || d[5] !== CONNECTION_REQUEST);
  if (r.openings.length === 0 || bad) return 'did not open with one RDP connection request';
  return r.openings.some((d) => d.includes(PASSWORD)) ? 'the password is in the opening request' : null;
}
const nothingSent = (r) => (r.bytes === 0 ? null : `${r.bytes} bytes sent to the server`);
const nothingSentEarly = (r) => (r.earlyBytes === 0 ? null : `${r.earlyBytes} bytes sent before the answer`);
const wentOn = (r) => (r.bytes > 0 ? null : 'did not go on after yes');
const failed = (r) => (r.error ? null : 'reported no error');
const neverAsked = (r) => (r.questions.length === 0 ? null : 'asked about a certificate');

function cases() {
  const nla = { certificate: 'self', selected: PROTOCOL.NLA, nla: true };
  const tlsOnly = { certificate: 'self', selected: PROTOCOL.TLS, nla: false };
  return [
    { name: 'NLA, refused', run: { ...nla, answer: 'no' }, checks: [askedOnceAbout('self'), nothingSent, failed] },
    { name: 'NLA, accepted', run: { ...nla, answer: 'yes' }, checks: [askedOnceAbout('self'), nothingSentEarly, wentOn] },
    { name: 'TLS only, refused', run: { ...tlsOnly, answer: 'no' }, checks: [askedOnceAbout('self'), nothingSent, failed] },
    { name: 'TLS only, accepted', run: { ...tlsOnly, answer: 'yes' }, checks: [askedOnceAbout('self'), nothingSentEarly, wentOn] },
    { name: 'signed by an authority the library trusts, refused', run: { ...nla, certificate: 'signed', trustCa: true, answer: 'no' }, checks: [askedOnceAbout('signed'), nothingSent, failed] },
    { name: 'the app goes away while asked', run: { ...nla, answer: 'close' }, checks: [askedOnceAbout('self'), nothingSent] },
    { name: 'server picks unencrypted RDP, NLA on', run: { ...nla, selected: PROTOCOL.RDP, answer: 'yes' }, checks: [neverAsked, nothingSent, failed] },
    { name: 'server picks unencrypted RDP, NLA off', run: { ...tlsOnly, selected: PROTOCOL.RDP, answer: 'yes' }, checks: [neverAsked, nothingSent, failed] },
  ];
}

function report(name, result, checks) {
  const problems = [...(result.timedOut ? ['timed out'] : []), ...[opensPlainly, ...checks].map((check) => check(result)).filter(Boolean)];
  console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${name}${problems.length ? `: ${problems.join('; ')} (error: ${result.error})` : ''}`);
  return problems.length === 0;
}

/** The app keeps the trusted servers, so the helper must ask again after a yes, about the same certificate or a new one. */
async function askAgainAfterYes() {
  const configDir = freshConfigDir();
  const run = { selected: PROTOCOL.NLA, nla: true, configDir };
  await connect({ ...run, certificate: 'self', answer: 'yes' });
  const same = await connect({ ...run, certificate: 'self', answer: 'no' });
  const changed = await connect({ ...run, certificate: 'signed', answer: 'no' });
  return [
    report('same certificate after a yes', same, [askedOnceAbout('self'), nothingSent, failed]),
    report('another certificate after a yes', changed, [askedOnceAbout('signed'), nothingSent, failed]),
  ].every(Boolean);
}

let passed = false;
try {
  makeCertificates();
  const results = await Promise.all([
    ...cases().map(async (c) => report(c.name, await connect({ ...c.run, configDir: freshConfigDir() }), c.checks)),
    askAgainAfterYes(),
  ]);
  passed = results.every(Boolean);
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(passed ? 0 : 1);
