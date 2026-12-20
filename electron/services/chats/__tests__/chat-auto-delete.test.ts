// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { AUTO_DELETE_CHOICES, autoDeleteDays, expiredChats } from '../chat-auto-delete.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 3, 12);

const chat = (chatId: string, ageDays: number, pinned = false) => ({ chatId, updatedAt: NOW - ageDays * DAY, pinned });
const notLive = () => false;

describe('auto-delete of old chats', () => {
  it('removes only chats whose last activity is older than the chosen time', () => {
    const chats = [chat('fresh', 1), chat('edge', 30), chat('old', 30.01), chat('ancient', 400)];
    expect(expiredChats(chats, NOW, 30, notLive)).toEqual(['old', 'ancient']);
  });

  it('removes nothing while the setting is off', () => {
    expect(expiredChats([chat('ancient', 4000)], NOW, 0, notLive)).toEqual([]);
  });

  it('keeps pinned chats and chats running in the app', () => {
    const chats = [chat('pinned', 90, true), chat('live', 90), chat('old', 90)];
    expect(expiredChats(chats, NOW, 30, (id) => id === 'live')).toEqual(['old']);
  });

  it('reads the setting as one of the offered times, and anything else as off', () => {
    expect([30, 90, 180, 365].map(autoDeleteDays)).toEqual([30, 90, 180, 365]);
    expect([0, 7, -30, '30', null, undefined, Number.NaN].map(autoDeleteDays)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it('reads every time Settings offers as that time, so a choice there always deletes', () => {
    expect(AUTO_DELETE_CHOICES.map((c) => autoDeleteDays(c.days))).toEqual(AUTO_DELETE_CHOICES.map((c) => c.days));
  });
});
