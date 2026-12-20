import fs from 'node:fs';
import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { openTarget, type LinkQuestion, type OpenTargetDeps } from '../services/open-target.js';

async function confirmLink(question: LinkQuestion, win: BrowserWindow | null): Promise<boolean> {
  const options = {
    type: 'warning' as const,
    message: 'Open this link?',
    detail: `The link says:\n${question.label.slice(0, 300)}\n\nIt goes to:\n${question.target.slice(0, 1000)}`,
    buttons: ['Open', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  };
  const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
  return response === 0;
}

function systemOpenDeps(win: BrowserWindow | null): OpenTargetDeps {
  return {
    openExternal: (url) => shell.openExternal(url),
    openPath: (target) => shell.openPath(target),
    showItemInFolder: (target) => shell.showItemInFolder(target),
    exists: (target) => fs.existsSync(target),
    confirm: (question) => confirmLink(question, win),
  };
}

export function registerOpenTargetHandlers(): void {
  ipcMain.handle('open_target', async (e, args: { target: string; label?: unknown }) => {
    if (typeof args?.target !== 'string') throw new Error('open_target: target must be a string');
    const label = typeof args.label === 'string' ? args.label : undefined;
    await openTarget(args.target, systemOpenDeps(BrowserWindow.fromWebContents(e.sender)), { label });
  });
}
