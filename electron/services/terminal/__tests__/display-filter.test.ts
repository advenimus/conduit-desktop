// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { toPlainText } from '../ansi.js';
import { DisplayFilter, formatCommandEcho } from '../display-filter.js';

const ID = 'abcdef012345';
const START = `__CONDUIT_START_${ID}__`;
const end = (code: number) => `__CONDUIT_END_${ID}_EXIT_${code}__`;

describe('DisplayFilter', () => {
  let shown: string;
  let filter: DisplayFilter;

  beforeEach(() => {
    vi.useFakeTimers();
    shown = '';
    filter = new DisplayFilter((text) => {
      shown += text;
    });
  });

  afterEach(() => {
    filter.dispose();
    vi.useRealTimers();
  });

  describe('outside an execution', () => {
    it('passes ordinary output through unchanged', () => {
      filter.push('\x1b[32mhello\x1b[0m\r\nworld\r\n$ ');
      expect(shown).toBe('\x1b[32mhello\x1b[0m\r\nworld\r\n$ ');
    });

    it('hides marker lines typed by older MCP clients', () => {
      filter.push(`$ echo '__CONDUIT_START_abc12345__'; ls; echo '__CONDUIT_END_abc12345_EXIT_'"$?"'__'\r\n`);
      filter.push('__CONDUIT_START_abc12345__\r\nfile\r\n__CONDUIT_END_abc12345_EXIT_0__\r\n$ ');
      expect(shown).toBe('file\r\n$ ');
    });

    it('hides a marker line whose end arrives in two parts', () => {
      filter.push('__CONDUIT_START_abc12345__\r');
      filter.push('\nfile\r\n__CONDUIT_END_abc12345_EXIT_0__\r');
      filter.push('\n$ ');
      expect(shown).toBe('file\r\n$ ');
    });

    it('hides a marker line that ends in more than one carriage return, cut in between', () => {
      filter.push('__CONDUIT_START_abc12345__\r\r');
      filter.push('\nfile\r\n');
      expect(shown).toBe('file\r\n');
    });

    it('holds a possible partial marker briefly, then releases it', () => {
      filter.push('out\r\n__CON');
      expect(shown).toBe('out\r\n');
      vi.advanceTimersByTime(100);
      expect(shown).toBe('out\r\n__CON');
    });
  });

  describe('during an execution', () => {
    it('replaces the echoed wrapper with the real command and removes the end marker', () => {
      filter.push('$ ');
      filter.beginExec(ID, 'ls -la');
      filter.push(' __conduit_cmd=$(printf ...); printf ... START; ...\r\n');
      filter.push(`\x1b[?2004l\r${START}\r\nfile1\r\nfile2\r\n\r\n${end(0)}\r\n`);
      filter.push('\x1b[?2004h$ ');
      vi.advanceTimersByTime(100);
      expect(shown).toBe('$ \x1b[?2004lls -la\r\nfile1\r\nfile2\r\n\x1b[?2004h$ ');
    });

    it('keeps output that lacks a trailing newline next to the prompt, like a real terminal', () => {
      filter.beginExec(ID, "printf 'foo'");
      filter.push(`echo\r\n${START}\r\nfoo\r\n${end(0)}\r\n$ `);
      expect(shown).toBe("printf 'foo'\r\nfoo$ ");
    });

    it.each([
      ['output with no line end of its own', 'foo', '\r\n'],
      ['output with its own line end', 'foo\r\n', '\r\n'],
      ['output with no line end of its own, where a line end has two carriage returns,', 'foo', '\r\r\n'],
      ['output with its own line end, where a line end has two carriage returns,', 'foo\r\r\n', '\r\r\n'],
    ])('shows %s the same wherever its chunks are cut', (_what, output, lineEnd) => {
      const stream = `echo${lineEnd}${START}${lineEnd}${output}${lineEnd}${end(0)}${lineEnd}$ `;
      const showing = (chunks: string[]) => {
        let text = '';
        const f = new DisplayFilter((t) => { text += t; });
        f.beginExec(ID, 'run');
        chunks.forEach((c) => f.push(c));
        vi.advanceTimersByTime(100);
        f.dispose();
        return text;
      };
      const whole = showing([stream]);
      expect(whole).toBe(`run\r\n${output}$ `);
      for (let a = 1; a < stream.length; a++) {
        for (let b = a; b < stream.length; b++) {
          expect(showing([stream.slice(0, a), stream.slice(a, b), stream.slice(b)]), `cut at ${a} and ${b}`).toBe(whole);
        }
      }
    });

    it('shows a line feed that comes long after its carriage return', () => {
      filter.beginExec(ID, 'run');
      filter.push(`${START}\r\nout\r\n${end(0)}`);
      filter.push('\r');
      vi.advanceTimersByTime(100);
      filter.push('\nnext');
      expect(shown).toBe('run\r\nout\r\nnext');
    });

    it.each(['\r\n', '\r\r\n'])('never draws the prompt over the output, however long the pauses, with line ends of %j', (lineEnd) => {
      const stream = `${START}${lineEnd}foo${lineEnd}${end(0)}${lineEnd}$ `;
      for (let a = START.length + lineEnd.length; a < stream.length; a++) {
        for (let b = a; b < stream.length; b++) {
          let text = '';
          const f = new DisplayFilter((t) => { text += t; });
          f.beginExec(ID, 'run');
          for (const chunk of [stream.slice(0, a), stream.slice(a, b), stream.slice(b)]) {
            f.push(chunk);
            vi.advanceTimersByTime(100);
          }
          f.dispose();
          expect(toPlainText(text), `cut at ${a} and ${b}`).toContain('foo');
        }
      }
    });

    it('keeps the line end after an interrupted command that began right after another', () => {
      filter.beginExec(ID, 'first');
      filter.push(`${START}\r\none\r\n${end(0)}`);
      const next = 'fedcba543210';
      filter.beginExec(next, 'second');
      filter.push(`\r\n$ __CONDUIT_START_${next}__\r\ntwo^C`);
      filter.endExec(next);
      filter.push('\r\n$ ');
      expect(shown).toBe('first\r\nonesecond\r\ntwo^C\r\n$ ');
    });

    it('handles the end marker and its separator split across chunks', () => {
      filter.beginExec(ID, 'echo hi');
      filter.push(`${START}\r\nhi\r\n`);
      filter.push('\r\n');
      filter.push('__CONDUIT_END_');
      filter.push(`${ID}_EXIT_1`);
      filter.push('__\r');
      filter.push('\n$ ');
      expect(shown).toBe('echo hi\r\nhi\r\n$ ');
      expect(shown).not.toContain('__CONDUIT');
    });

    it('releases held trailing newlines when no end marker follows', () => {
      filter.beginExec(ID, 'tail -f log');
      filter.push(`${START}\r\nline\r\n`);
      expect(shown).toBe('tail -f log\r\nline');
      vi.advanceTimersByTime(100);
      expect(shown).toBe('tail -f log\r\nline\r\n');
    });

    it('forwards terminal queries immediately while the echo is hidden', () => {
      filter.beginExec(ID, 'Get-Date');
      filter.push('typed\x1b[6n');
      expect(shown).toBe('\x1b[6n');
    });

    it('shows the held echo if the shell never starts the command', () => {
      filter.beginExec(ID, 'ls');
      filter.push('>>> wrapper text\r\n');
      expect(shown).toBe('');
      vi.advanceTimersByTime(3_000);
      expect(shown).toBe('>>> wrapper text\r\n');
    });

    it('keeps holding while echo keeps arriving (slow line editors)', () => {
      filter.beginExec(ID, 'ls');
      for (let i = 0; i < 5; i++) {
        filter.push('x');
        vi.advanceTimersByTime(2_000);
      }
      expect(shown).toBe('');
      filter.push(`${START}\r\nout\r\n${end(0)}\r\n`);
      expect(shown).toBe('ls\r\nout');
    });

    it('endExec after an interrupt returns to normal pass-through', () => {
      filter.beginExec(ID, 'sleep 100');
      filter.push(`${START}\r\n`);
      filter.push('^C\r\n');
      filter.endExec(ID);
      filter.push('$ ');
      expect(shown).toBe('sleep 100\r\n^C\r\n$ ');
    });
  });

  describe('line ends around what is hidden', () => {
    const later = () => vi.advanceTimersByTime(100);
    const running = (output = '') => {
      filter.beginExec(ID, 'run');
      filter.push(`${START}\r\n${output}`);
    };

    it('keeps the first line end of a terminal that starts with one', () => {
      filter.push('\r\nhello');
      expect(shown).toBe('\r\nhello');
    });

    it('drops only the line end right after the end marker', () => {
      running(`one\r\n${end(0)}`);
      filter.push('$ ls\r\n');
      filter.push('\r\nfile');
      expect(shown).toBe('run\r\none$ ls\r\n\r\nfile');
    });

    it('drops it when it comes in its own chunk, and no other after that', () => {
      running(`one\r\n${end(0)}`);
      filter.push('\r\n$ ');
      filter.push('\r\nfile');
      expect(shown).toBe('run\r\none$ \r\nfile');
    });

    it('drops it though the output before the end marker had been held', () => {
      running('one\r\n');
      vi.advanceTimersByTime(10);
      filter.push(end(0));
      later();
      filter.push('\r\n$ ');
      expect(shown).toBe('run\r\none$ ');
    });

    it('shows one line end less for a command that printed nothing', () => {
      running();
      filter.push(`\r\n${end(0)}\r\n$ `);
      expect(shown).toBe('run\r\n$ ');
    });

    it('takes the end marker\'s own line end after held output was shown', () => {
      running('one\r\n');
      later();
      filter.push(`\r\n${end(0)}`);
      expect(shown).toBe('run\r\none\r\n');
    });

    it('keeps a line feed that came late, before an end marker of its own chunk', () => {
      running('out\r');
      later();
      filter.push('\n');
      filter.push(end(0));
      expect(shown).toBe('run\r\nout\r\n');
    });

    it('takes it from a later chunk that began with a late line feed', () => {
      running('a\r');
      later();
      filter.push(`\nb\r\n${end(0)}`);
      expect(shown).toBe('run\r\na\r\nb');
    });

    it.each(['\x1b[0m', '\x1b[1;32m\x1b[0m', '\x1b[1 q'])('takes it from before the codes %j', (codes) => {
      running(`foo\r\n${codes}${end(0)}`);
      expect(shown).toBe(`run\r\nfoo${codes}`);
    });

    it('takes only the last one, where codes come before more text', () => {
      running(`one\r\n\x1b[32mtwo\r\n${end(0)}`);
      expect(shown).toBe('run\r\none\r\n\x1b[32mtwo');
    });

    it('shows a line with no line end at once', () => {
      running();
      filter.push('Password: ');
      expect(shown).toBe('run\r\nPassword: ');
    });

    it('shows the lines before what may be the end marker', () => {
      running();
      filter.push('a\r\n__CON');
      expect(shown).toBe('run\r\na');
    });

    it('hides an end marker that starts a chunk and is cut', () => {
      running('out ');
      filter.push('__CONDUIT_E');
      filter.push(end(0).slice('__CONDUIT_E'.length));
      expect(shown).toBe('run\r\nout ');
    });

    it('holds what may be a marker on a line that was started over', () => {
      filter.push('ok\r\nold\r__CON');
      expect(shown).toBe('ok\r\n');
    });

    it('holds nothing for a last line of color codes only', () => {
      filter.push('a\r\n\x1b[0m');
      expect(shown).toBe('a\r\n\x1b[0m');
    });

    it('keeps a new command\'s echo hidden though output was held when it began', () => {
      filter.push('out\r\n__CON');
      filter.beginExec(ID, 'ls');
      filter.push('wrapper text');
      later();
      expect(shown).toBe('out\r\n__CON');
    });
  });
});

describe('formatCommandEcho', () => {
  it('joins lines with CRLF and ends with a line break', () => {
    expect(formatCommandEcho('for i in 1 2; do\n  echo $i\ndone\n')).toBe('for i in 1 2; do\r\n  echo $i\r\ndone\r\n');
  });

  it('limits very long commands', () => {
    const echo = formatCommandEcho(Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n'));
    expect(echo.split('\r\n')).toHaveLength(32);
    expect(echo).toContain('… (70 more lines)');
  });

  it('removes escape and control characters from the command', () => {
    expect(formatCommandEcho('echo \x1b[2Jhi\x07')).toBe('echo [2Jhi\r\n');
  });

  it('ends with one line break however many the command ends with', () => {
    expect(formatCommandEcho('ls\n\n')).toBe('ls\r\n');
  });

  it('cuts a line that is too long, and no line at the limit', () => {
    expect(formatCommandEcho('a'.repeat(2_000))).toBe(`${'a'.repeat(2_000)}\r\n`);
    expect(formatCommandEcho('a'.repeat(2_001))).toBe(`${'a'.repeat(2_000)}…\r\n`);
  });

  it('shows as many lines as the limit whole', () => {
    expect(formatCommandEcho(Array(30).fill('x').join('\n'))).toBe(`${'x\r\n'.repeat(30)}`);
  });
});
