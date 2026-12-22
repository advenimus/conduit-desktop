// @vitest-environment node
import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import ssh2 from 'ssh2';
import { describe, expect, it } from 'vitest';
import { ScreenMirror } from '../../terminal/screen-mirror.js';
import { SecretScrubber, type ScrubVault } from '../secret-scrubber.js';

const HIDDEN = '[credential: Key 0]';

/** A vault with one stored key per value, named Key 0, Key 1 and so on. */
function vaultOf(...keys: readonly string[]): ScrubVault {
  return {
    isUnlocked: () => true,
    contentStamp: () => 'same',
    listEntries: () => keys.map((_, i) => ({ id: String(i), name: `Key ${i}`, entry_type: 'credential', config: {} })),
    getEntry: (id) => {
      const [password, private_key] = [null, keys[Number(id)]];
      return { password, private_key };
    },
  };
}

const hide = (stored: string, text: string): string => new SecretScrubber().scrub(vaultOf(stored), text);

const sshKey = (): string => ssh2.utils.generateKeyPairSync('ed25519').private;

const quoted = (text: string): string => text.trimEnd().split('\n').map((line) => `> ${line}`).join('\n');

describe('a stored key file, shown in another way than it is stored', () => {
  const KEY = sshKey();
  const [BEGIN, OPENING, ...REST] = KEY.trimEnd().split('\n');
  const END = REST.pop()!;
  const hiddenLines = REST.map(() => HIDDEN);

  it('is hidden whole when the end of the text is trimmed', () => {
    expect(hide(KEY, `$ cat key\n${KEY.trimEnd()}`)).toBe(`$ cat key\n${HIDDEN}`);
  });

  it('is hidden whole when it is shown as it is stored', () => {
    expect(hide(KEY, `$ cat key\n${KEY}$ `)).toBe(`$ cat key\n${HIDDEN}\n$ `);
  });

  it('is hidden line by line behind a mark on each line', () => {
    expect(hide(KEY, quoted(KEY))).toBe([BEGIN, OPENING, ...hiddenLines, END].map((line) => `> ${line}`).join('\n'));
  });

  it('is hidden line by line when only its first lines are shown', () => {
    expect(hide(KEY, KEY.split('\n').slice(0, 5).join('\n'))).toBe([BEGIN, OPENING, HIDDEN, HIDDEN, HIDDEN].join('\n'));
  });

  it('is hidden line by line when its line ends differ', () => {
    expect(hide(KEY.replaceAll('\n', '\r\n'), KEY)).toBe([BEGIN, OPENING, ...hiddenLines, END, ''].join('\n'));
    expect(hide(KEY, KEY.replaceAll('\n', '\r\n'))).toBe([BEGIN, OPENING, ...hiddenLines, END, ''].join('\r\n'));
  });
});

/** Bytes that look random and are the same in every run. */
function bytes(name: string, size: number): Buffer {
  const parts = Array.from({ length: Math.ceil(size / 64) }, (_, i) => createHash('sha512').update(`${name} ${i}`).digest());
  return Buffer.concat(parts).subarray(0, size);
}

const linesOf = (text: string, width: number): string[] => text.match(new RegExp(`.{1,${width}}`, 'g')) ?? [];

const pem = (label: string, body: Buffer): string =>
  [`-----BEGIN ${label}-----`, ...linesOf(body.toString('base64'), 64), `-----END ${label}-----`, ''].join('\n');

/** The lines of `text`, with those of `secret` replaced. */
const without = (text: string, secret: readonly string[]): string =>
  text.split('\n').map((line) => (secret.includes(line) ? HIDDEN : line)).join('\n');

/** The line an authorized_keys file holds for a key: its kind and numbers, each after its length. */
function sshPublicLine(key: KeyObject): string {
  const { kty, e, n, x, y } = key.export({ format: 'jwk' });
  const number = (first: number, ...rest: (string | undefined)[]): Buffer => Buffer.concat([Buffer.from([first]), ...rest.map((part) => Buffer.from(part!, 'base64url'))]);
  const [kind, ...parts] = kty === 'RSA'
    ? ['ssh-rsa', Buffer.from(e!, 'base64url'), number(0, n)]
    : ['ecdsa-sha2-nistp521', Buffer.from('nistp521'), number(4, x, y)];
  const sized = [Buffer.from(kind as string), ...(parts as Buffer[])].flatMap((part) => [Buffer.from([0, 0, part.length >> 8, part.length & 255]), part]);
  return `${kind as string} ${Buffer.concat(sized).toString('base64')}`;
}

describe('the lines of a stored key file', () => {
  it('leaves the header lines of an encrypted RSA key readable', () => {
    const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
      .export({ type: 'pkcs1', format: 'pem', cipher: 'aes-128-cbc', passphrase: 'only for this test' }) as string;
    const [begin, procType, dekInfo, blank, ...body] = key.trimEnd().split('\n');
    const end = body.pop()!;
    expect([procType, dekInfo.slice(0, 10), blank]).toEqual(['Proc-Type: 4,ENCRYPTED', 'DEK-Info: ', '']);
    expect(hide(key, quoted(key))).toBe(quoted([begin, procType, dekInfo, blank, ...body.map(() => HIDDEN), end].join('\n')));
  });

  it('leaves another key readable that opens like the stored one', () => {
    const [stored, other] = [sshKey(), sshKey()];
    expect(other.split('\n')[1]).toBe(stored.split('\n')[1]);
    expect(hide(stored, other)).toBe(other);
  });

  it('leaves the first line of an OpenSSH key as ssh-keygen writes it readable, and hides one that says more', () => {
    const [begin, ...lines] = sshKey().trimEnd().split('\n');
    const end = lines.pop()!;
    const [opening, ...rest] = linesOf(lines.join(''), 70);
    expect(hide([begin, opening, ...rest, end].join('\n'), opening)).toBe(opening);
    expect(hide([begin, `${opening}Q`, ...rest, end].join('\n'), `${opening}Q`)).toBe(HIDDEN);
  });

  it('hides a random text behind a long word, and only that', () => {
    const [word, random] = ['x'.repeat(20), bytes('tail', 40).toString('base64url').slice(0, 48)];
    const name = `${'monthly-report-of-the-shop-front-for-the-'}office`;
    const line = (secret: string): string => `${word} ${secret} ${name}`;
    expect(hide(line(random), `seen: ${line(random)}`)).toBe(`seen: ${HIDDEN}`);
    expect(hide(line(random), `seen: ${random} ${name}`)).toBe(`seen: ${HIDDEN} ${name}`);
  });

  it('leaves the public half of a stored key readable, also where it repeats lines of the private file', () => {
    const made = ssh2.utils.generateKeyPairSync('rsa', { bits: 2048 });
    const pairs = [generateKeyPairSync('rsa', { modulusLength: 2048 }), generateKeyPairSync('ec', { namedCurve: 'P-521' })]
      .map(({ privateKey, publicKey }) => [privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, sshPublicLine(publicKey)]);
    for (const [stored, shown] of [[made.private, made.public], ...pairs]) {
      const repeated = stored.split('\n').filter((line) => line.length === 64 && shown.includes(line));
      expect(repeated.length).toBeGreaterThan(0);
      expect(hide(stored, `authorized_keys: ${shown} deploy@web`)).toBe(`authorized_keys: ${shown} deploy@web`);
      expect(hide(stored, `${repeated[0]}\n${shown}\n${repeated[0]}`)).toBe(`${HIDDEN}\n${shown}\n${HIDDEN}`);
      expect(hide(`${shown}\nthe door code is 4711`, `${shown}\nthe door code is 4711`)).toBe(HIDDEN);
    }
  });

  it('hides a key stored without its line breaks, whose one line opens like every OpenSSH key', () => {
    const [begin, ...body] = sshKey().trimEnd().split('\n');
    const end = body.pop()!;
    expect(hide([begin, body.join(''), end].join('\n'), `key=${body.join('')}`)).toBe(`key=${HIDDEN}`);
  });

  it('hides the key of a certificate chain and leaves its certificates, which are public, readable', () => {
    const key = pem('PRIVATE KEY', bytes('key', 1217));
    const chain = pem('CERTIFICATE', bytes('server', 1100)) + pem('CERTIFICATE', bytes('issuer', 1300));
    for (const stored of [key + chain, chain + key]) {
      expect(hide(stored, quoted(stored))).toBe(quoted(without(stored, linesOf(bytes('key', 1217).toString('base64'), 64))));
      expect(hide(stored, chain)).toBe(chain);
    }
    expect(hide(chain, `$ cat chain\n${chain}`)).toBe(`$ cat chain\n${HIDDEN}\n`);
  });

  it('hides what stands on one line with the start or the end of a certificate', () => {
    const [first, second] = [bytes('first', 32).toString('base64'), bytes('second', 32).toString('base64')];
    const settings = (one: string, two: string): string =>
      JSON.stringify({ one, cert: pem('CERTIFICATE', bytes('server', 1100)).trimEnd(), two });
    expect(hide(settings(first, second), `${settings(first, second)} `.replace('{', '{ '))).toBe(`${settings(HIDDEN, HIDDEN)} `.replace('{', '{ '));
  });

  it('hides the key in a Google service account file, as it is stored and as the lines it stands for', () => {
    const key = pem('PRIVATE KEY', bytes('google', 1217));
    const account = {
      type: 'service_account',
      project_id: 'shop-front-production-europe-west-1-backup',
      private_key_id: bytes('id', 20).toString('hex'),
      private_key: key,
      client_email: 'nightly-report-reader-for-the-shop-front@shop-front.iam.gserviceaccount.com',
      client_id: '104857600123456789012',
      auth_uri: 'https://accounts.google.com/o/oauth2/auth',
      client_x509_cert_url: 'https://www.googleapis.com/robot/v1/metadata/x509/nightly-report-reader%40shop-front.iam.gserviceaccount.com',
    };
    const hidden = { ...account, private_key_id: HIDDEN, private_key: without(key, linesOf(bytes('google', 1217).toString('base64'), 64)) };
    for (const stored of [JSON.stringify(account, null, 2), JSON.stringify(account)]) {
      expect(hide(stored, key)).toBe(hidden.private_key);
      expect(hide(stored, `$ cat account.json\n${stored}`)).toBe(`$ cat account.json\n${HIDDEN}`);
      expect(hide(stored, JSON.stringify(account, null, 4))).toBe(JSON.stringify(hidden, null, 4));
    }
  });

  it('hides every line, a short last one too, whichever line breaks the key is stored with', () => {
    const key = pem('PRIVATE KEY', bytes('breaks', 1217));
    const body = linesOf(bytes('breaks', 1217).toString('base64'), 64);
    expect(body.at(-1)).toHaveLength(24);
    for (const lineBreak of ['\n', '\r\n', '\r', '\\n', '\\r\\n']) {
      expect(hide(key.replaceAll('\n', lineBreak), quoted(key)), JSON.stringify(lineBreak)).toBe(quoted(without(key, body)));
    }
  });

  it('hides an indented key, as a YAML file holds it', () => {
    const body = linesOf(bytes('yaml', 1217).toString('base64'), 64);
    const yaml = ['tls:', '  key: |', ...pem('PRIVATE KEY', bytes('yaml', 1217)).trimEnd().split('\n').map((line) => `    ${line}`)].join('\n');
    expect(hide(yaml, pem('PRIVATE KEY', bytes('yaml', 1217)))).toBe(without(pem('PRIVATE KEY', bytes('yaml', 1217)), body));
  });

  it('hides the short hex lines of an OpenVPN static key', () => {
    const body = linesOf(bytes('vpn', 256).toString('hex'), 32);
    const key = ['#', '# 2048 bit OpenVPN static key', '#', '-----BEGIN OpenVPN Static key V1-----', ...body, '-----END OpenVPN Static key V1-----'].join('\n');
    expect(hide(key, quoted(key))).toBe(quoted(without(key, body)));
  });

  it('hides the long random texts in a settings file and leaves its names, paths and addresses readable', () => {
    const access = bytes('aws', 30).toString('base64');
    const token = bytes('token', 48).toString('base64url');
    const digest = bytes('digest', 32).toString('hex').toUpperCase();
    const settings = (first: string, second: string, third: string): string => [
      '# Settings of the shop front, kept by the operations team',
      `aws_secret_access_key = ${first}`,
      `  api_token: "${second}"`,
      `DIGEST=${third}`,
      'region = eu-west-1',
      'log_group = /aws/lambda/production/shop-front-nightly-report-generator',
      'home = https://shop.example.com/operations/runbooks/how-to-restart-the-shop-front',
      '----------------------------------------------------------------',
      '/srv/shop/releases/current',
      'MAINTENANCEWINDOW',
    ].join('\n');
    const stored = settings(access, token, digest);
    expect(hide(stored, quoted(stored))).toBe(quoted(settings(HIDDEN, HIDDEN, HIDDEN)));
  });
});

describe('where a stored key file turns up', () => {
  const KEY = pem('PRIVATE KEY', bytes('web', 1217));
  const BODY = linesOf(bytes('web', 1217).toString('base64'), 64);

  it('hides a key on the screen of a terminal that is narrower than its lines', async () => {
    const mirror = new ScreenMirror(40, 10);
    mirror.write(quoted(KEY).replaceAll('\n', '\r\n'));
    const { lines } = await mirror.snapshot(200);
    mirror.dispose();
    expect(hide(KEY, lines.join('\n'))).toBe(quoted(without(KEY, BODY)));
  });

  it('hides a key in the address of a form, which sends its line breaks as CR and LF', () => {
    const query = new URLSearchParams({ key: KEY.replaceAll('\n', '\r\n') }).toString();
    const left = without(KEY, BODY).split('\n').map((line) => (line === HIDDEN ? line : new URLSearchParams({ '': line }).toString().slice(1)));
    expect(hide(KEY, `https://a.example/save?${query}`)).toBe(`https://a.example/save?key=${left.join('%0D%0A')}`);
  });
});

describe('ordinary texts beside stored key files', () => {
  const read = (file: string): string => readFileSync(new URL(`../../../../${file}`, import.meta.url), 'utf8');
  const cut = (text: string, count: number): string[] => {
    const lines = text.split('\n');
    const size = Math.ceil(lines.length / count);
    return Array.from({ length: count }, (_, i) => lines.slice(i * size, (i + 1) * size).join('\n'));
  };
  const log = (i: number): string => Array.from({ length: 40 }, (_, line) => {
    const id = bytes(`log ${i} ${line}`, 32);
    return `2026-12-22T10:${String(line).padStart(2, '0')}:07.120Z INFO [web-${i}] request ${id.toString('hex')} served from /srv/shop/releases/${id.toString('base64url')} sha256:${id.toString('base64')}`;
  }).join('\n');

  it('changes none of 200 of them', () => {
    const texts = [
      ...cut(read('package-lock.json'), 60),
      ...cut(read('electron/ipc-server/server.ts'), 40),
      ...cut(read('docs/FEATURES.md'), 30),
      ...cut(read('scripts/build-linux.sh'), 10),
      ...Array.from({ length: 40 }, (_, i) => log(i)),
      ...Array.from({ length: 10 }, sshKey),
      ...Array.from({ length: 10 }, (_, i) => pem('CERTIFICATE', bytes(`other ${i}`, 1200)) + pem('RSA PRIVATE KEY', bytes(`other key ${i}`, 1191))),
    ];
    const vault = vaultOf(
      sshKey(),
      ssh2.utils.generateKeyPairSync('rsa', { bits: 2048 }).private,
      ssh2.utils.generateKeyPairSync('ecdsa', { bits: 256 }).private,
      pem('PRIVATE KEY', bytes('web', 1217)) + pem('CERTIFICATE', bytes('server', 1100)),
      JSON.stringify({ type: 'service_account', private_key: pem('PRIVATE KEY', bytes('google', 1217)) }, null, 2),
    );
    const scrubber = new SecretScrubber();
    expect(texts).toHaveLength(200);
    expect(texts.filter((text) => text.includes('"integrity": "sha512-')).length).toBeGreaterThan(50);
    for (const text of texts) expect(scrubber.scrub(vault, text)).toBe(text);
  });
});

describe('a vault with many key files', () => {
  it('hides all of them, shown line by line in one text, in a bounded time', () => {
    const keys = Array.from({ length: 500 }, (_, i) => pem('PRIVATE KEY', bytes(`many ${i}`, 2375)));
    const scrubber = new SecretScrubber();
    const vault = vaultOf(...keys);
    const started = Date.now();
    const shown = scrubber.scrub(vault, quoted(keys.join('')));
    expect(Date.now() - started).toBeLessThan(3_000);
    const left = shown.split('\n').filter((line) => !/^> \[credential: Key \d+\]$/.test(line));
    expect(new Set(left)).toEqual(new Set(['> -----BEGIN PRIVATE KEY-----', '> -----END PRIVATE KEY-----']));
  });
});
