// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({ app: { isPackaged: false } }));
const files = vi.hoisted(() => ({ readdir: vi.fn(), readFile: vi.fn() }));
vi.mock('electron', () => electron);
vi.mock('node:fs/promises', () => ({ default: files }));
vi.mock('../../services/env-config.js', () => ({ devServerUrl: (page: string) => `http://localhost:1420/${page}` }));

const FONT = Buffer.from('wOF2 the font');
const fetchFont = vi.fn<(url: string) => Promise<Response>>();

/** A fresh copy of the module, as after an app start. */
async function started() {
  vi.resetModules();
  return import('../menu-font.js');
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  electron.app.isPackaged = false;
  fetchFont.mockReset().mockImplementation(async () => new Response(FONT));
  files.readdir.mockReset().mockResolvedValue(['InterVariable-Italic-FCBEiFp6.woff2', 'InterVariable-DiVDrmQJ.woff2', 'main-aaaaaaaa.js']);
  files.readFile.mockReset().mockResolvedValue(FONT);
  vi.stubGlobal('fetch', fetchFont);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the font of popup menus', () => {
  it('has nothing to give before the font was read', async () => {
    expect((await started()).menuFontScript()).toBeNull();
  });

  it('comes from the dev server in development and is read once, however often it is asked for', async () => {
    const { loadMenuFont, menuFontScript } = await started();
    await Promise.all([loadMenuFont(), loadMenuFont()]);
    await loadMenuFont();
    expect(fetchFont.mock.calls).toEqual([['http://localhost:1420/design-system/fonts/InterVariable.woff2']]);
    expect(menuFontScript()).toContain(FONT.toString('base64'));
  });

  it("comes from the app's own files when packaged, and is the upright one", async () => {
    electron.app.isPackaged = true;
    const { loadMenuFont, menuFontScript } = await started();
    await loadMenuFont();
    expect(fetchFont).not.toHaveBeenCalled();
    expect(files.readFile.mock.calls[0][0]).toMatch(/dist[\\/]assets[\\/]InterVariable-DiVDrmQJ\.woff2$/);
    expect(menuFontScript()).toContain(FONT.toString('base64'));
  });

  it('keeps every written sign apart, as the app does, and turns on no other letter shapes', async () => {
    const { fontScript } = await started();
    expect(fontScript(FONT)).toContain(`featureSettings: '"calt" 0'`);
    expect(fontScript(FONT)).not.toMatch(/cv11|ss03/);
  });

  it.each([
    ['the server does not answer', () => fetchFont.mockRejectedValueOnce(new Error('refused'))],
    ['the server has no such file', () => fetchFont.mockResolvedValueOnce(new Response('no', { status: 404 }))],
    ['a page comes back instead of the font', () => fetchFont.mockResolvedValueOnce(new Response('<!DOCTYPE html>'))],
  ])('leaves menus on the system font when %s, and tries again next time', async (_why, fail) => {
    fail();
    const { loadMenuFont, menuFontScript } = await started();
    await loadMenuFont();
    expect(menuFontScript()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    await loadMenuFont();
    expect(menuFontScript()).not.toBeNull();
  });

  it('says so when a packaged app holds no such font', async () => {
    electron.app.isPackaged = true;
    files.readdir.mockResolvedValue(['InterVariable-Italic-FCBEiFp6.woff2']);
    const { loadMenuFont, menuFontScript } = await started();
    await loadMenuFont();
    expect(menuFontScript()).toBeNull();
    expect(warn).toHaveBeenCalled();
  });
});
