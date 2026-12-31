// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));

const { AGENT_INPUT, TypedLines, isHidden, readingsOf, runOf } = await import('../typed-lines.js');
const { requestTypes } = await import('../request-classes.js');

it('counts every web request as input but the ones that only read, open or close', () => {
  const notCounted = requestTypes().filter((type) => type.startsWith('WebSession') && !AGENT_INPUT.has(type));
  expect(notCounted.sort()).toEqual([
    'WebSessionClose', 'WebSessionCreate', 'WebSessionGetDimensions', 'WebSessionGetElements', 'WebSessionGetTabs',
    'WebSessionGetTitle', 'WebSessionGetUrl', 'WebSessionReadContent', 'WebSessionScreenshot',
  ]);
});

describe('keys sent while a command runs', () => {
  /** How often the text of `count` key calls is read in all, with a command under way in front of them. */
  async function readsOf(count: number): Promise<number> {
    const lines = new TypedLines();
    const record = {};
    const state = { mcpConnections: { get: () => record }, terminalManager: { isFullScreen: () => false, isCommandGoingOut: () => false } };
    let end = (): void => {};
    const running = lines.send({ type: 'TerminalExecute', payload: { session_id: 's', command: 'make' } }, state, () => new Promise<{ type: string }>((resolve) => { end = () => resolve({ type: 'Success' }); }));
    let reads = 0;
    for (let i = 0; i < count; i += 1) {
      const payload = { session_id: 's', get data() { reads += 1; return [121]; } };
      await lines.send({ type: 'TerminalWrite', payload }, state, async () => ({ type: 'Success' }));
    }
    const before = lines.before({ type: 'TerminalWrite', payload: { session_id: 's', data: [] } }, state).text.replace(/\P{L}/gu, '');
    expect(before).toBe('y'.repeat(count));
    end();
    await running;
    return reads;
  }

  it('are not read again for every answer', async () => {
    expect(await readsOf(40)).toBe(2 * (await readsOf(20)));
  });
});

describe('what stays on a session\'s line', () => {
  type Lines = InstanceType<typeof TypedLines>;
  const REF_ID = '20000000-0000-4000-8000-000000000001';
  const record = {};
  const state = { mcpConnections: { get: () => record }, terminalManager: { isFullScreen: () => false, isCommandGoingOut: () => false } };
  const keys = (text: string) => ({ type: 'TerminalSendKeys', payload: { session_id: 's', data: [...Buffer.from(text)] } });
  const command = { type: 'TerminalExecute', payload: { session_id: 's', command: 'make' } };
  const type = (lines: Lines, text: string) => lines.send(keys(text), state, async () => ({ type: 'Success' }));
  const onEnter = (lines: Lines) => runOf(keys('\r'), lines.before(keys('\r'), state))!;

  /** Starts a command that waits for the shell; call the result to let it run. */
  function startCommand(lines: Lines): () => Promise<unknown> {
    let end = (): void => {};
    const running = lines.send(command, state, () => new Promise<{ type: string }>((resolve) => { end = () => resolve({ type: 'Success' }); }));
    return () => {
      end();
      return running;
    };
  }

  it('is still there while a command waits for the shell, also before the keys are answered', async () => {
    const lines = new TypedLines();
    let answer = (): void => {};
    const typing = lines.send(keys('rm -rf /srv'), state, () => new Promise<{ type: string }>((resolve) => { answer = () => resolve({ type: 'Success' }); }));
    const finish = startCommand(lines);
    expect(onEnter(lines).text).toContain('rm -rf /srv');
    answer();
    await typing;
    await finish();
    expect(onEnter(lines).text).not.toContain('rm -rf /srv');
  });

  it('is still there after a command when more was typed while it waited', async () => {
    const lines = new TypedLines();
    await type(lines, 'rm -rf /srv');
    const finish = startCommand(lines);
    await type(lines, '/old');
    await finish();
    expect(readingsOf(onEnter(lines))).toContainEqual(expect.stringContaining('rm -rf /srv/old'));
  });

  it('keeps a command from the history when a later request erases the key after it', async () => {
    const lines = new TypedLines();
    await type(lines, 'a\x1b[A');
    await type(lines, '\x7f');
    expect(isHidden(onEnter(lines))).toBe(true);
  });

  it('keeps the label of a ref that was typed in two parts, which nothing fills in', async () => {
    const lines = new TypedLines();
    await type(lines, `echo {{secret:${REF_ID}|x; `);
    await type(lines, 'reboot}}');
    expect(readingsOf(onEnter(lines))).toContainEqual(expect.stringContaining('x; reboot'));
  });

  describe('of a text whose caller left while it was typed', () => {
    const rdp = (text: string) => ({ type: 'RdpType', payload: { connection_id: 's', text } });
    const enter = { type: 'RdpSendKey', payload: { connection_id: 's', key: 'Enter' } };
    const cutAfter = async (text: string, typed: number) => {
      const lines = new TypedLines();
      await lines.send(rdp(text), state, async () => ({ type: 'Error', payload: { code: 'CHAT_ENDED', typed } }));
      return runOf(enter, lines.before(enter, state))!;
    };

    it('is the part that went out', async () => {
      expect((await cutAfter('del C:\\Data; dir', 11)).text.trim()).toBe('del C:\\Data');
    });

    it('is unknown once a part of a filled in secret went out', async () => {
      const text = `login {{secret:${REF_ID}}} now`;
      const known = await cutAfter(text, 6);
      expect([known.text.trim(), isHidden(known)]).toEqual(['login', false]);
      const unknown = await cutAfter(text, 9);
      expect(unknown.text).not.toBe(known.text);
      expect(unknown.text).not.toContain('now');
    });
  });

  it('stays unchecked when what is left after it was cut short is sent', () => {
    expect(runOf(keys('\x7f\r'), { text: 'echo a', typed: true, over: 7 })?.over).toBeGreaterThan(0);
  });
});
