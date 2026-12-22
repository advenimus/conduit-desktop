// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { requestRisk } from '../request-classes.js';
import { secretCommandRefusal } from '../secret-command.js';
import { EMPTY_LINE } from '../typed-lines.js';

const REF = '{{cred:20000000-0000-4000-8000-000000000001}}';
const OTHER_REF = '{{cred:30000000-0000-4000-8000-000000000002}}';
const KEY_FILE = '-----BEGIN KEY-----\nabc\n-----END KEY-----\n';
const WAYS = ['a command', 'keys'] as const;

/** The code of the refusal for `text` with `values` filled in for its refs; 'sent' when there is none. */
function answerTo(way: (typeof WAYS)[number], text: string, values: readonly string[]): string {
  const request = (typed: string) => (way === 'a command'
    ? { type: 'TerminalExecute', payload: { session_id: 'ssh-1', command: typed } }
    : { type: 'TerminalSendKeys', payload: { session_id: 'ssh-1', data: [...Buffer.from(typed)] } });
  const filled = values.reduce((done, value, i) => done.replace([REF, OTHER_REF][i], () => value), text);
  const refusal = secretCommandRefusal(request(text), { ...request(filled), filledIn: values }, EMPTY_LINE, () => requestRisk(request(text), null, EMPTY_LINE));
  return refusal === null ? 'sent' : (refusal.payload as { code: string }).code;
}

describe('a stored secret that is a command', () => {
  it.each([
    ['with a tab before its short name', REF, ['ls\trm>x']],
    ['on a second line', REF, ['abc\nx;rm>f y']],
    ['beside a password that may hold one by chance', `${REF} ${OTHER_REF}`, ['hunter2', 'ls\trm>x']],
    ['that puts the words of the text after a key file on a line of their own', `${REF} reboot`, [KEY_FILE]],
    ['that leads the delete of a temp file elsewhere', `rm -f /tmp/${REF}`, ['../srv/data']],
    ['that gives the delete of a temp file one more', `rm -f /tmp/a${REF}`, [' /srv/data']],
    ['that adds to the delete of a temp file', `rm -f /tmp/a ${REF}`, ['-r /srv/data']],
    ['that hands the next line to a pipe, beside a risky command', `rm -rf /tmp/x ${REF}`, ['a |']],
    ['that opens a quote beside a risky command', `rm -rf /tmp/x ${REF}`, ['a "']],
    ['that adds a command in a quote the agent left open', `rm -rf /tmp/x ${REF}"`, ["a';"]],
  ])('is refused: %s', (_what, text, values) => {
    for (const way of WAYS) expect(answerTo(way, text, values), way).toBe('SECRET_IS_COMMAND');
  });

  it('is refused when only the second of two secrets sends the line', () => {
    expect(answerTo('keys', `login ${REF} ${OTHER_REF}; reboot`, ['hunter2', KEY_FILE])).toBe('SECRET_IS_COMMAND');
  });

  it.each([
    ['a password', `mysql -u root -p'${REF}' shop`, ['aB$9!kQ2']],
    ['a password beside a risky command', `rm -rf /tmp/x '${REF}'`, ['hunter2']],
    ['a password that starts with the key that ends a pager, after a risky command', `sudo rm x\r${REF}\r`, ['Qw3rty']],
    ['two of them', `login ${REF} ${OTHER_REF}`, ['hunter2', 'hunter3']],
  ])('lets %s through', (_what, text, values) => {
    for (const way of WAYS) expect(answerTo(way, text, values), way).toBe('sent');
  });
});
