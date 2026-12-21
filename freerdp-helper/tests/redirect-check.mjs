// A server the user trusts may send the client on to another one and name the certificate to expect there.
// That certificate still needs the app's answer: without a yes, the second session must never open.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  buildConnectCommand,
  createFrameParser,
  decodeMessage,
} from '../../scripts/gateway-test/lib/helper-protocol.mjs';

const [helper, server] = process.argv.slice(2);
const TIMEOUT_MS = 20_000;

const CASES = [
  { name: 'redirected while connecting, refused', when: 'connecting', answers: [true, false], asked: 2, opens: false },
  { name: 'redirected while connecting, accepted', when: 'connecting', answers: [true, true], asked: 2, opens: true },
  // Questions are only possible while connecting, so a later redirect is refused with no question.
  { name: 'redirected after the session opened', when: 'open', answers: [true, true], asked: 1, opens: false, reason: /moved this session to another computer/ },
];

function run({ when, answers }) {
  return new Promise((done) => {
    const configDir = mkdtempSync(join(tmpdir(), 'conduit-redirect-'));
    const seen = [];
    let questions = 0;
    let reason = null;
    let client;
    const target = spawn(server, [when], { stdio: ['ignore', 'pipe', 'inherit'] });
    const timer = setTimeout(() => finish(`nothing decided after ${TIMEOUT_MS} ms`), TIMEOUT_MS);

    function finish(error) {
      clearTimeout(timer);
      client?.kill('SIGKILL');
      target.kill('SIGKILL');
      rmSync(configDir, { recursive: true, force: true });
      done({ error, seen, questions, reason, opened: seen.includes('session-open 2') });
    }

    function connect(port) {
      client = spawn(helper, [], {
        env: { ...process.env, OPENSSL_MODULES: join(dirname(helper), 'ossl-modules') },
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      client.on('error', (error) => finish(error.message));
      client.on('exit', () => finish(null));
      const parser = createFrameParser((type, body) => {
        const message = decodeMessage(type, body);
        if (message.kind === 'disconnected' || message.kind === 'error') {
          reason = message.error ?? message.message ?? null;
          finish(null);
        }
        if (message.kind !== 'cert') return;
        const accept = answers[questions] ?? false;
        questions += 1;
        client.stdin.write(`${JSON.stringify({ type: 'cert_response', id: message.id, accept })}\n`);
      });
      client.stdout.on('data', (chunk) => parser.feed(chunk));
      client.stdin.write(
        buildConnectCommand({
          host: '127.0.0.1',
          port,
          username: 'user',
          password: 'unused',
          enableNla: false,
          skipCertVerification: false,
          configDir,
        }),
      );
    }

    let pending = '';
    target.on('error', (error) => finish(error.message));
    target.stdout.on('data', (chunk) => {
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        seen.push(line);
        if (line.startsWith('port ')) connect(Number(line.slice(5)));
        if (line === 'redirect-failed 1' || line.startsWith('setup-failed')) finish(line);
        if (line === 'session-open 2') finish(null);
      }
    });
  });
}

const results = await Promise.all(
  CASES.map(async (expected) => {
    const r = await run(expected);
    const problems = [
      r.error,
      r.seen.includes('redirected 1') && r.seen.includes('connection 2') ? null : 'the client never reached the second server',
      r.questions === expected.asked ? null : `asked ${r.questions} times, not ${expected.asked}`,
      !expected.reason || expected.reason.test(r.reason ?? '') ? null : `the reason given was ${r.reason}`,
      r.opened === expected.opens ? null : `the redirected session ${r.opened ? 'opened' : 'did not open'}`,
    ].filter(Boolean);
    console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${expected.name}${problems.length ? `: ${problems.join('; ')} (server saw: ${r.seen.join(', ')})` : ''}`);
    return problems.length === 0;
  }),
);
process.exit(results.every(Boolean) ? 0 : 1);
