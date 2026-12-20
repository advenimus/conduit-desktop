import { describe, expect, it, vi } from 'vitest';
import { deliverMenuAction, type MenuWindow } from '../menu-delivery.js';

function window(over: Partial<{ visible: boolean; minimized: boolean; loading: boolean }> = {}) {
  const { visible = true, minimized = false, loading = false } = over;
  const send = vi.fn();
  const win: MenuWindow = {
    isVisible: () => visible,
    isMinimized: () => minimized,
    webContents: { isLoading: () => loading, send },
  };
  return { win, send };
}

describe('a menu command reaching the main window', () => {
  it('goes to the window shown on screen without bringing it forward', () => {
    const { win, send } = window();
    const show = vi.fn(() => win);
    deliverMenuAction('settings', win, show);
    expect(show).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith('menu-action', 'settings');
  });

  it('brings a window closed to the tray back first, so the command does not happen out of sight', () => {
    const hidden = window({ visible: false });
    const show = vi.fn(() => hidden.win);
    deliverMenuAction('new-chat', hidden.win, show);
    expect(show).toHaveBeenCalledTimes(1);
    expect(hidden.send).toHaveBeenCalledWith('menu-action', 'new-chat');
  });

  it('brings a minimised window back first', () => {
    const minimized = window({ minimized: true });
    const show = vi.fn(() => minimized.win);
    deliverMenuAction('settings', minimized.win, show);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('opens a window when there is none', () => {
    const fresh = window();
    const show = vi.fn(() => fresh.win);
    deliverMenuAction('about', null, show);
    expect(show).toHaveBeenCalledTimes(1);
    expect(fresh.send).toHaveBeenCalledWith('menu-action', 'about');
  });

  it('does nothing for Close tab while no window is shown: there is no tab in front to close', () => {
    const hidden = window({ visible: false });
    const show = vi.fn(() => hidden.win);
    deliverMenuAction('close-tab', hidden.win, show);
    deliverMenuAction('close-tab', null, show);
    expect(show).not.toHaveBeenCalled();
    expect(hidden.send).not.toHaveBeenCalled();
  });

  it('does not send to a window that is still loading its page', () => {
    const loading = window({ loading: true });
    deliverMenuAction('settings', null, () => loading.win);
    expect(loading.send).not.toHaveBeenCalled();
  });
});
