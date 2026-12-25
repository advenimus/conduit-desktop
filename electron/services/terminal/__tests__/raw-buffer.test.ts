// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => ({ emit: null as ((data: string) => void) | null }));

vi.mock('electron', () => ({}));
vi.mock('../pty.js', () => ({
  parseShellType: (s?: string | null) => s ?? 'default',
  createLocalPty: () => ({
    pty: { onData: (cb: (d: string) => void) => { fakes.emit = cb; }, onExit: () => {}, write: () => {}, resize: () => {} },
    file: '/bin/zsh',
    kill: () => {},
  }),
}));

const { TerminalManager } = await import('../manager.js');

/**
 * What readBuffer answered for a whole stream in one chunk before raw output was kept as it came: one
 * character at a time. It no longer holds chunk by chunk: a line end cut in two used to lose its line.
 * Two more things are new: carriage returns at the very end wait for what comes next, so the line still
 * shows, and any number of them right before a line feed are part of the line end.
 */
function answerInOneChunk(stream: string, lines: number): string {
  let kept: string[] = [];
  let current = '';
  for (const ch of stream.replace(/\r+$/, '').replace(/\r+\n/g, '\n')) {
    if (ch === '\n') {
      kept.push(current);
      current = '';
      if (kept.length > 10_000) kept = kept.slice(1_000);
    } else if (ch === '\r') current = '';
    else current += ch;
  }
  const all = current ? [...kept, current] : kept;
  return all.slice(Math.max(0, all.length - lines)).join('\n');
}

/** Small fixed-seed generator, so a failure repeats. */
function seeded(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

const PIECES = ['\n', '\r\n', '\r\r\n', '\r', '\r', '\n', '', 'a', 'prompt $ ', '\x1b[32mok\x1b[0m', 'é', '日本', '😀', '100%', 'x'.repeat(90)];

function randomChunks(seed: number, count: number): string[] {
  const next = seeded(seed);
  return Array.from({ length: count }, () => Array.from({ length: 1 + next(9) }, () => PIECES[next(PIECES.length)]).join(''));
}

describe('the raw output an older MCP client reads', () => {
  let manager: InstanceType<typeof TerminalManager>;
  let sessionId: string;
  const emit = (data: string) => fakes.emit!(data);

  beforeEach(() => {
    manager = new TerminalManager(() => null as never);
    sessionId = manager.createLocalShell(null, null);
  });
  afterEach(() => manager.dispose());

  it('keeps a line whose end arrives in two parts', () => {
    emit('one\r');
    emit('\ntwo\r\n$ ');
    expect(manager.readBuffer(sessionId, 10)).toBe('one\ntwo\n$ ');
  });

  it('shows a line that ends in a carriage return as it stands, until other text starts it over', () => {
    emit('50%\r');
    expect(manager.readBuffer(sessionId, 1)).toBe('50%');
    emit('60%');
    expect(manager.readBuffer(sessionId, 1)).toBe('60%');
  });

  it.each([
    ['an empty chunk between the two parts', ['one\r', '', '\ntwo'], 'one\ntwo'],
    ['a line end with more than one carriage return', ['one\r', '\r', '\ntwo'], 'one\ntwo'],
    ['more than one carriage return, then other text: the line starts over', ['one\r', '\r', 'two'], 'two'],
  ])('reads %s as it would in one chunk', (_what, chunks, answer) => {
    chunks.forEach(emit);
    expect(manager.readBuffer(sessionId, 10)).toBe(answer);
    const whole = manager.createLocalShell(null, null);
    emit(chunks.join(''));
    expect(manager.readBuffer(whole, 10)).toBe(answer);
  });

  it('reads the same for any output, whatever chunks it came in', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const id = manager.createLocalShell(null, null);
      const chunks = randomChunks(seed, 60);
      chunks.forEach((chunk, i) => {
        emit(chunk);
        const lines = [0, 1, 3, 100, 100_000][i % 5];
        expect(manager.readBuffer(id, lines), `seed ${seed}, chunk ${i}, ${lines} lines`).toBe(answerInOneChunk(chunks.slice(0, i + 1).join(''), lines));
      });
      manager.close(id);
    }
  });

  it('keeps as many lines as before once there are over 10,000', () => {
    const chunks: string[] = [];
    let sent = 0;
    for (const upTo of [9_999, 10_000, 10_001, 10_500, 11_000, 11_001, 25_250]) {
      const chunk = Array.from({ length: upTo - sent }, (_, i) => `line ${sent + i}\r\n`).join('');
      sent = upTo;
      chunks.push(chunk);
      emit(chunk);
      expect(manager.readBuffer(sessionId, 1_000_000), `${upTo} lines`).toBe(answerInOneChunk(chunks.join(''), 1_000_000));
    }
  });

  it('gives every line to a client that names no number, and none for null', () => {
    emit('one\r\ntwo\r\n$ ');
    expect(manager.readBuffer(sessionId, undefined as never)).toBe('one\ntwo\n$ ');
    expect(manager.readBuffer(sessionId, null as never)).toBe('');
  });

  it('keeps only the end of a line that never ends', () => {
    emit('$ start\n');
    const chunk = 'x'.repeat(65_535) + 'y';
    for (let i = 0; i < 80; i++) emit(chunk);
    const line = manager.readBuffer(sessionId, 1);
    expect(line.length).toBe(4 * 1024 * 1024);
    expect(line).toBe(chunk.repeat(80).slice(-4 * 1024 * 1024));
  });

  describe('past 4 MiB of text', () => {
    const MiB = 1024 * 1024;
    /** A line of a letter that is 1 MiB with its line end. */
    const wholeLine = (letter: string) => `${letter.repeat(MiB - 1)}\r\n`;
    const starts = () => manager.readBuffer(sessionId, 100).split('\n').map((line) => line[0]);

    it('drops the oldest lines, and goes on reading the newer ones', () => {
      [...'abcdef'].forEach((letter) => emit(wholeLine(letter)));
      expect(starts()).toEqual(['c', 'd', 'e', 'f']);
      emit('g\r\n');
      expect(starts()).toEqual(['d', 'e', 'f', 'g']);
    });

    it('counts the line still being written toward the limit', () => {
      emit(wholeLine('a'));
      emit(wholeLine('b'));
      emit('p'.repeat(3 * MiB));
      expect(starts()).toEqual(['b', 'p']);
    });

    it('keeps the end of a single longer line once it ends', () => {
      emit(`${'x'.repeat(5 * MiB)}end\r\n`);
      expect(manager.readBuffer(sessionId, 1) === `${'x'.repeat(4 * MiB - 4)}end`).toBe(true);
    });

  });
});
