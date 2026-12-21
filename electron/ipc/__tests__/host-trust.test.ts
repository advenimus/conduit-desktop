// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));

const { registerHostTrustHandlers, TRUST_PROMPT_EVENT, TRUST_PROMPT_RESOLVED_EVENT } = await import('../host-trust.js');
const { TrustPromptManager } = await import('../../services/host-trust/trust-prompts.js');

const INFO = {
  protocol: 'ssh' as const, kind: 'new' as const, hop: 'target' as const, host: 'h', port: 22,
  connection_name: null, fingerprint: 'SHA256:a', description: 'ssh-ed25519', certificate: null, previous: null,
};

function setup(window: { focused: boolean } | null = { focused: true }) {
  const handlers = new Map<string, (e: unknown, raw: unknown) => unknown>();
  const sent: Array<[string, unknown]> = [];
  const flashFrame = vi.fn();
  const prompts = new TrustPromptManager();
  registerHostTrustHandlers(
    {
      prompts,
      getMainWindow: () => (window ? { isDestroyed: () => false, isFocused: () => window.focused, flashFrame, webContents: { send: (c: string, p: unknown) => void sent.push([c, p]) } } : null),
    },
    { handle: (channel, listener) => void handlers.set(channel, listener) },
  );
  return { handlers, sent, prompts, flashFrame };
}

describe('host trust IPC', () => {
  it('shows the question in the window and takes the answer from it', async () => {
    const { handlers, sent, prompts, flashFrame } = setup({ focused: false });
    const outcome = prompts.request(INFO);
    const [[channel, info]] = sent as [[string, { request_id: string }]];
    expect(channel).toBe(TRUST_PROMPT_EVENT);
    expect(flashFrame).toHaveBeenCalledWith(true);
    expect(await handlers.get('host_trust_list_pending')!(null, undefined)).toHaveLength(1);

    await expect(handlers.get('host_trust_respond')!(null, { request_id: info.request_id, answer: 'once' })).resolves.toBe(true);
    await expect(outcome).resolves.toBe('once');
    expect(sent[1]).toEqual([TRUST_PROMPT_RESOLVED_EVENT, { request_id: info.request_id, outcome: 'once' }]);
    await expect(handlers.get('host_trust_respond')!(null, { request_id: info.request_id, answer: 'once' })).rejects.toThrow(/already/);
  });

  it('refuses an answer that is not one of the choices', async () => {
    const { handlers } = setup();
    await expect(handlers.get('host_trust_respond')!(null, { request_id: 'x', answer: 'yes' })).rejects.toThrow(/not an answer/);
    await expect(handlers.get('host_trust_respond')!(null, null)).rejects.toThrow(/not an answer/);
  });

  it('counts no window as not trusted', async () => {
    const { prompts } = setup(null);
    await expect(prompts.request(INFO)).resolves.toBe('no-window');
  });
});
