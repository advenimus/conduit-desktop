// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeIpc } from './sync-fakes.js';
import { ApprovalQueue, type QuestionInput } from '../../services/approval-queue.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));

const { registerApprovalHandlers, QUESTION_ASKED_EVENT, QUESTION_ANSWERED_EVENT } = await import('../approval.js');

const QUESTION: QuestionInput = {
  kind: 'always_ask',
  vault: { id: '/data/Work.conduit', name: 'Work' },
  agent_name: 'Claude Code',
  detail: { type: 'reveal', secret_kind: 'credential', target_id: 'c1', target_name: 'admin', owner_name: null, purpose: 'read it out' },
};

function fakeWindow(focused = true) {
  return { isDestroyed: () => false, isFocused: () => focused, flashFrame: vi.fn(), webContents: { send: vi.fn() } };
}

function setup(win: ReturnType<typeof fakeWindow> | null) {
  const queue = new ApprovalQueue();
  const ipc = new FakeIpc();
  let lockListener: (paths: readonly string[]) => void = () => {};
  let teamCloseListener: (vaultId: string) => void = () => {};
  const clearScrubber = vi.fn();
  registerApprovalHandlers(
    {
      queue,
      getMainWindow: () => win as never,
      onLocked: (listener) => { lockListener = listener; },
      onTeamVaultClosed: (listener) => { teamCloseListener = listener; },
      clearScrubber,
    },
    ipc,
  );
  return {
    queue,
    ipc,
    lock: (paths: readonly string[] = ['/data/Work.conduit']) => lockListener(paths),
    closeTeamVault: (vaultId = 'team-v1') => teamCloseListener(vaultId),
    clearScrubber,
  };
}

beforeEach(() => vi.useRealTimers());

describe('approval IPC', () => {
  it('keeps a question waiting when no window is open, and lists it for the next window', async () => {
    vi.useFakeTimers();
    const { queue, ipc } = setup(null);
    let settled = false;
    void queue.ask(QUESTION).then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(settled).toBe(false);
    expect(await ipc.invoke('approval_list_pending')).toEqual([expect.objectContaining({ agent_name: 'Claude Code' })]);
  });

  it('shows a question in the window and flashes it when not focused', () => {
    const win = fakeWindow(false);
    const { queue } = setup(win);
    void queue.ask(QUESTION);
    expect(win.webContents.send).toHaveBeenCalledWith(QUESTION_ASKED_EVENT, queue.listPending()[0]);
    expect(win.flashFrame).toHaveBeenCalledWith(true);
  });

  it('tells notices outside the window of each question and its answer, with or without a window', () => {
    const queue = new ApprovalQueue();
    const outside = { asked: vi.fn(), answered: vi.fn() };
    registerApprovalHandlers(
      { queue, getMainWindow: () => null, onLocked: () => {}, onTeamVaultClosed: () => {}, clearScrubber: vi.fn(), outsideWindow: outside },
      new FakeIpc(),
    );
    void queue.ask(QUESTION);
    const [question] = queue.listPending();
    expect(outside.asked).toHaveBeenCalledWith(question);
    queue.answer(question.request_id, { choice: 'once' });
    expect(outside.answered).toHaveBeenCalledWith(question.request_id, { choice: 'once' });
  });

  it("leaves a receipt in the asking chat for a question with no tool call row, and none for one on a row or outside a chat", () => {
    const queue = new ApprovalQueue();
    const noteChat = vi.fn();
    registerApprovalHandlers({ queue, getMainWindow: () => null, onLocked: () => {}, onTeamVaultClosed: () => {}, clearScrubber: vi.fn(), noteChat }, new FakeIpc());
    const chat = { id: 'chat-1', name: 'Check the NAS' };
    void queue.ask({ ...QUESTION, chat });
    void queue.ask({ ...QUESTION, chat, tool_call_id: 'toolu_1' });
    void queue.ask(QUESTION);
    const [reveal, onRow, outside] = queue.listPending();
    queue.answer(reveal.request_id, { choice: 'deny', note: 'not now' }, { via: 'phone', phone: 'iPhone', verified: false });
    queue.answer(onRow.request_id, { choice: 'once' });
    queue.answer(outside.request_id, { choice: 'once' });
    expect(noteChat.mock.calls).toEqual([
      ['chat-1', { type: 'question_receipt', id: reveal.request_id, title: 'Show a secret to an agent?', choice: 'deny', note: 'not now', by: { via: 'phone', phone: 'iPhone', verified: false } }],
    ]);
  });

  it('takes the first answer, tells the window, and refuses a second', async () => {
    const win = fakeWindow();
    const { queue, ipc } = setup(win);
    const answer = queue.ask(QUESTION);
    const id = queue.listPending()[0].request_id;
    await ipc.invoke('approval_respond', { request_id: id, choice: 'deny', note: ' not now ' });
    expect(await answer).toEqual({ choice: 'deny', note: 'not now' });
    expect(win.webContents.send).toHaveBeenCalledWith(QUESTION_ANSWERED_EVENT, { request_id: id, answer: { choice: 'deny', note: 'not now' } });
    await expect(ipc.invoke('approval_respond', { request_id: id, choice: 'once' })).rejects.toThrow(/already answered/);
  });

  it('refuses a choice the question does not offer, and a malformed answer, leaving it waiting', async () => {
    const { queue, ipc } = setup(fakeWindow());
    void queue.ask(QUESTION);
    const id = queue.listPending()[0].request_id;
    await expect(ipc.invoke('approval_respond', { request_id: id, choice: 'asset_in_chat' })).rejects.toThrow(/not offered/);
    await expect(ipc.invoke('approval_respond', { request_id: id, approved: true })).rejects.toThrow(/not an answer/);
    await expect(ipc.invoke('approval_respond', null)).rejects.toThrow(/not an answer/);
    expect(queue.listPending()).toHaveLength(1);
  });

  it('denies the waiting questions about a personal vault that locks, and drops the scrubber', async () => {
    const { queue, lock, clearScrubber } = setup(fakeWindow());
    const answer = queue.ask(QUESTION);
    lock();
    expect(await answer).toEqual({ choice: 'deny', note: 'The vault locked.' });
    expect(clearScrubber).toHaveBeenCalled();
  });

  it('denies the waiting questions about a team vault that locks or closes, and drops the scrubber', async () => {
    const { queue, closeTeamVault, clearScrubber } = setup(fakeWindow());
    const answer = queue.ask({ ...QUESTION, vault: { id: 'team-v1', name: 'Clinic' } });
    closeTeamVault();
    expect(await answer).toEqual({ choice: 'deny', note: 'The vault locked.' });
    expect(queue.listPending()).toEqual([]);
    expect(clearScrubber).toHaveBeenCalled();
  });

  it('a lock of one vault leaves the questions about other open vaults waiting', async () => {
    const { queue, lock, closeTeamVault } = setup(fakeWindow());
    void queue.ask(QUESTION);
    void queue.ask({ ...QUESTION, vault: { id: 'team-v1', name: 'Clinic' } });
    const home = queue.ask({ ...QUESTION, vault: { id: '/data/Home.conduit', name: 'Home' } });
    lock(['/data/Work.conduit']);
    closeTeamVault('team-v1');
    expect(queue.listPending().map((q) => q.vault.name)).toEqual(['Home']);
    void home;
  });
});
