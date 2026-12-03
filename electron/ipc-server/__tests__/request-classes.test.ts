// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { handlerAsksItself, requestClass, requestTool, toolRequest } from '../request-classes.js';
import { TOOL_CLASSES } from '../../services/ai/tool-classes.js';
import { SECRET_REQUEST_TYPES } from '../handlers/secrets.js';
import { KNOWLEDGE_REQUEST_TYPES } from '../handlers/knowledge.js';
import { ENTRY_REQUEST_TYPES } from '../handlers/entries.js';
import { CREDENTIAL_REQUEST_TYPES } from '../handlers/credentials.js';
import { DOCUMENT_REQUEST_TYPES } from '../handlers/documents.js';
import { VNC_REQUEST_TYPES } from '../handlers/vnc.js';
import { SCHEDULED_REQUEST_TYPES } from '../handlers/scheduled.js';
import { actingSessionId } from '../agent-requests.js';

const notOwn = { isOwnSession: () => false };
const here = path.dirname(fileURLToPath(import.meta.url));

/** Every request type the socket server answers: its switch cases plus the handler modules' sets. */
function handledRequestTypes(): string[] {
  const source = fs.readFileSync(path.join(here, '..', 'server.ts'), 'utf-8');
  const cases = [...source.matchAll(/^\s*case '([A-Za-z]+)':/gm)].map((m) => m[1]);
  return [...new Set([...cases, ...SECRET_REQUEST_TYPES, ...KNOWLEDGE_REQUEST_TYPES, ...ENTRY_REQUEST_TYPES, ...CREDENTIAL_REQUEST_TYPES, ...DOCUMENT_REQUEST_TYPES, ...VNC_REQUEST_TYPES, ...SCHEDULED_REQUEST_TYPES])].sort();
}

describe('which tool each request belongs to', () => {
  it('names a known tool for every request the server answers, so none skips the approval mode', () => {
    const types = handledRequestTypes();
    expect(types.length).toBeGreaterThanOrEqual(83);
    for (const type of types) {
      const tool = requestTool(type);
      expect([type, tool !== null && Object.hasOwn(TOOL_CLASSES, tool)]).toEqual([type, true]);
    }
  });
});

describe('approval classes and session claims', () => {
  // Act requests that do not work in an open session: they open one, or change the vault.
  const NO_SESSION = new Set([
    'LocalShellCreate', 'ConnectionOpen', 'WebSessionCreate', 'CredentialCreate', 'CredentialDelete', 'EntryUpdateNotes',
    'DocumentCreate', 'DocumentUpdate', 'SshKeyGenerate', 'CommandExecute', 'KbImportNotes',
    'SecretCreate', 'SecretRotate', 'SecretCommit', 'SecretDiscard', 'SecretCapture',
    'ScheduledChatCreate', 'ScheduledChatUpdate', 'ScheduledChatDelete',
  ]);
  const payload = { session_id: 's1', connection_id: 's1', id: 's1' };

  it('claim-checks every request that acts in a session, so an approval never lets one agent act in another\'s', () => {
    for (const type of handledRequestTypes()) {
      if (requestClass({ type, payload }, notOwn) === 'look' || NO_SESSION.has(type)) continue;
      expect([type, actingSessionId(type, payload)]).toEqual([type, 's1']);
    }
  });

  it('keeps claim-checking the Look requests that still change what another agent sees', () => {
    for (const type of ['RdpResize', 'WebSessionSwitchTab', 'WebSessionCloseTab', 'ConnectionClose', 'WebSessionClose']) {
      expect([type, actingSessionId(type, payload)]).toEqual([type, 's1']);
    }
  });
});

describe('the tool class of a request on the socket', () => {
  it('is the class of the tool that sends it', () => {
    expect(requestClass({ type: 'EntryList', payload: {} }, notOwn)).toBe('look');
    expect(requestClass({ type: 'TerminalExecute', payload: { session_id: 's1' } }, notOwn)).toBe('act');
    expect(requestClass({ type: 'CredentialDelete', payload: { id: 'c1' } }, notOwn)).toBe('always-ask');
  });

  it('makes creating, changing, pausing, resuming and deleting a scheduled chat always-ask, whatever the call says', () => {
    const own = { isOwnSession: () => true };
    for (const type of ['ScheduledChatCreate', 'ScheduledChatUpdate', 'ScheduledChatDelete']) {
      for (const payload of [{}, { paused: true }, { paused: false }, { scheduled_chat_id: 's1', id: 's1', session_id: 's1' }]) {
        expect([type, requestClass({ type, payload }, own)]).toEqual([type, 'always-ask']);
        expect([type, requestClass({ type, payload }, notOwn)]).toEqual([type, 'always-ask']);
      }
    }
    expect(requestTool('ScheduledChatCreate')).toBe('scheduled_chat_create');
    expect(requestTool('ScheduledChatUpdate')).toBe('scheduled_chat_update');
    expect(requestTool('ScheduledChatDelete')).toBe('scheduled_chat_delete');
  });

  it('makes listing the scheduled chats a Look', () => {
    expect(requestClass({ type: 'ScheduledChatList', payload: {} }, notOwn)).toBe('look');
  });
});

describe('the class of a request that depends on the call', () => {
  const own = (id: string) => ({ isOwnSession: (s: string) => s === id });

  it('makes closing a session or tab the agent opened Look, and anyone else\'s Act', () => {
    expect(requestClass({ type: 'ConnectionClose', payload: { id: 's1' } }, own('s1'))).toBe('look');
    expect(requestClass({ type: 'ConnectionClose', payload: { id: 's2' } }, own('s1'))).toBe('act');
    expect(requestClass({ type: 'WebSessionCloseTab', payload: { session_id: 'w1', tab_id: 't1' } }, own('w1'))).toBe('look');
    expect(requestClass({ type: 'WebSessionCloseTab', payload: { session_id: 'w2', tab_id: 't1' } }, own('w1'))).toBe('act');
    expect(requestClass({ type: 'WebSessionClose', payload: { session_id: 'w1' } }, own('w1'))).toBe('look');
    expect(requestClass({ type: 'WebSessionClose', payload: { session_id: 'w2' } }, own('w1'))).toBe('act');
  });

  it('reads the closed session from the request\'s own field only', () => {
    expect(requestClass({ type: 'ConnectionClose', payload: { session_id: 's1' } }, own('s1'))).toBe('act');
    expect(requestClass({ type: 'WebSessionClose', payload: { id: 'w1' } }, own('w1'))).toBe('act');
    expect(requestClass({ type: 'ConnectionClose', payload: { id: '' } }, own(''))).toBe('act');
    expect(requestClass({ type: 'ConnectionClose', payload: { id: 7 } }, { isOwnSession: () => true })).toBe('act');
    expect(requestClass({ type: 'ConnectionClose' }, { isOwnSession: () => true })).toBe('act');
  });

  it('never asks whether another request closes the agent\'s own session', () => {
    let asked = false;
    requestClass({ type: 'TerminalExecute', payload: { session_id: 's1', id: 's1' } }, { isOwnSession: () => { asked = true; return true; } });
    expect(asked).toBe(false);
  });

  it('makes a credential read that reveals the value always-ask', () => {
    expect(requestClass({ type: 'CredentialGet', payload: { id: 'c1' } }, notOwn)).toBe('look');
    expect(requestClass({ type: 'CredentialGet', payload: { id: 'c1', reveal: true, purpose: 'x' } }, notOwn)).toBe('always-ask');
  });

  it('makes a request no tool sends always-ask', () => {
    expect(requestTool('Shutdown')).toBeNull();
    expect(requestTool('toString')).toBeNull();
    expect(requestClass({ type: 'Shutdown', payload: {} }, notOwn)).toBe('always-ask');
    expect(requestClass({ type: 'constructor' }, notOwn)).toBe('always-ask');
  });
});

describe('the request a tool sends for its action', () => {
  it('is the first request listed for the tool', () => {
    expect(toolRequest('terminal_execute')).toBe('TerminalExecute');
    expect(toolRequest('terminal_send_keys')).toBe('TerminalSendKeys');
    expect(toolRequest('website_read_content')).toBe('WebSessionReadContent');
    expect(toolRequest('connection_close')).toBe('ConnectionClose');
    expect(toolRequest('connection_open')).toBe('ConnectionOpen');
    expect(toolRequest('credential_read')).toBe('CredentialGet');
  });

  it('is none for a tool that sends no request of its own name, or no tool', () => {
    expect(toolRequest('entry_edit_notes')).toBeNull();
    expect(toolRequest('echo')).toBeNull();
    expect(toolRequest('toString')).toBeNull();
  });

  it('maps back to the tool for every tool that has one', () => {
    for (const tool of Object.keys(TOOL_CLASSES)) {
      const type = toolRequest(tool);
      if (type !== null) expect([tool, requestTool(type)]).toEqual([tool, tool]);
    }
  });
});

describe('requests whose handler asks the user itself', () => {
  it('is only a credential read that reveals the value', () => {
    expect(handlerAsksItself({ type: 'CredentialGet', payload: { id: 'c1', reveal: true } })).toBe(true);
    expect(handlerAsksItself({ type: 'CredentialGet', payload: { id: 'c1' } })).toBe(false);
    expect(handlerAsksItself({ type: 'CredentialGet', payload: { id: 'c1', reveal: 'true' } })).toBe(false);
    expect(handlerAsksItself({ type: 'CredentialGet' })).toBe(false);
    expect(handlerAsksItself({ type: 'CredentialDelete', payload: { id: 'c1', reveal: true } })).toBe(false);
  });
});
