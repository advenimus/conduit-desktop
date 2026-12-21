// A server the user trusts may send the client on to another one and name the certificate to expect there.
// That certificate still needs the app's answer: without it, the second session must never open.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import {
  buildConnectCommand,
  createFrameParser,
  decodeMessage,
} from '../../scripts/gateway-test/lib/helper-protocol.mjs';

const [helper, server, configDir] = process.argv.slice(2);
const TIMEOUT_MS = 20_000;

const seen = [];
let questions = 0;
let client;

const target = spawn(server, [], { stdio: ['ignore', 'pipe', 'inherit'] });
const timer = setTimeout(() => finish(`nothing decided after ${TIMEOUT_MS} ms`), TIMEOUT_MS);

function finish(error) {
  clearTimeout(timer);
  client?.kill('SIGKILL');
  target.kill('SIGKILL');
  if (error) {
    console.error(`FAIL: ${error}\nServer saw: ${seen.join(', ')}\nQuestions: ${questions}`);
    process.exit(1);
  }
  console.log("PASS: the redirected connection did not open without the app's answer");
  process.exit(0);
}

function refused() {
  const reached = seen.includes('redirected 1') && seen.includes('connection 2');
  finish(reached ? null : 'the client never got as far as the second server');
}

function connect(port) {
  client = spawn(helper, [], {
    env: { ...process.env, OPENSSL_MODULES: join(dirname(helper), 'ossl-modules') },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  client.on('error', (error) => finish(error.message));
  client.on('exit', refused);
  const parser = createFrameParser((type, body) => {
    const message = decodeMessage(type, body);
    if (message.kind === 'disconnected' || message.kind === 'error') refused();
    if (message.kind !== 'cert') return;
    questions += 1;
    const accept = questions === 1;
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
    if (line === 'session-open 2') finish('the redirected session opened');
  }
});
