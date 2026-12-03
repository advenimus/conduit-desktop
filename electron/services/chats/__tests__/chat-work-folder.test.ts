// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chatWorkFolder, removeChatWorkFolder } from '../chat-work-folder.js';

const CHAT = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';

describe("a chat's working folder", () => {
  it('is removed with the chat; a name that is not a chat id removes nothing', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chat-work-'));
    fs.mkdirSync(chatWorkFolder(dataDir, CHAT), { recursive: true });
    fs.mkdirSync(path.join(dataDir, 'chats', 'saved'), { recursive: true });
    removeChatWorkFolder(dataDir, '../saved');
    removeChatWorkFolder(dataDir, '');
    expect(fs.existsSync(path.join(dataDir, 'chats', 'saved'))).toBe(true);
    expect(fs.existsSync(path.join(dataDir, 'chats', 'work'))).toBe(true);
    removeChatWorkFolder(dataDir, CHAT);
    expect(fs.existsSync(chatWorkFolder(dataDir, CHAT))).toBe(false);
  });
});
