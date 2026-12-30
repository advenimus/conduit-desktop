// @vitest-environment node
/** When a remote desktop's picture goes to the window: the rules RDP and VNC sessions share. */
import { beforeEach, describe, expect, it } from 'vitest';
import { followWindow, PictureDelivery } from '../picture-delivery.js';

let sent: string[];
let hasPicture: boolean;
let window: { visible: boolean; minimized: boolean } | null;
let pictures: PictureDelivery;

const change = (name: string) => pictures.change(() => sent.push(name));

beforeEach(() => {
  sent = [];
  hasPicture = true;
  window = { visible: true, minimized: false };
  pictures = new PictureDelivery(
    () => window && { isVisible: () => window!.visible, isMinimized: () => window!.minimized },
    () => {
      if (hasPicture) sent.push('whole');
      return hasPicture;
    },
  );
});

describe('a remote desktop whose tab', () => {
  it('has not said where it is gets every change as it comes', () => {
    change('a');
    change('b');
    expect(sent).toEqual(['a', 'b']);
  });

  it('is out of sight gets nothing, and the whole picture once when it is seen again', () => {
    pictures.setTabOnScreen(false);
    change('a');
    change('b');
    expect(sent).toEqual([]);

    pictures.setTabOnScreen(true);
    change('c');
    expect(sent).toEqual(['whole', 'c']);
  });

  it('has an empty canvas gets the whole picture, at once in sight and with the next card out of sight', () => {
    pictures.fillEmptyCanvas();
    expect(sent).toEqual(['whole']);

    pictures.setTabOnScreen(false);
    pictures.fillEmptyCanvas();
    expect(sent).toEqual(['whole']);
    expect(pictures.sendForCard()).toBe(true);
    expect(sent).toEqual(['whole', 'whole']);
  });
});

describe('a session card', () => {
  it('brings the picture of a tab out of sight only when the screen changed since the last one', () => {
    pictures.setTabOnScreen(false);
    expect(pictures.sendForCard()).toBe(false);
    change('a');
    expect(pictures.sendForCard()).toBe(true);
    expect(pictures.sendForCard()).toBe(false);
    expect(sent).toEqual(['whole']);
  });

  it('asks again when there was no picture to send yet', () => {
    pictures.setTabOnScreen(false);
    change('a');
    hasPicture = false;
    expect(pictures.sendForCard()).toBe(false);
    hasPicture = true;
    expect(pictures.sendForCard()).toBe(true);
  });
});

describe('a window nobody sees', () => {
  // Either answer alone means hidden: Windows is not trusted to give both.
  const hidden = {
    'in the tray': { visible: false, minimized: false },
    'minimised': { visible: false, minimized: true },
    'minimised but still called visible': { visible: true, minimized: true },
    'gone': null,
  };

  it.each(Object.entries(hidden))('%s gets nothing, and the whole picture once when it shows again, even if the screen is still by then', (_name, state) => {
    window = state;
    change('a');
    pictures.fillEmptyCanvas();
    pictures.setTabOnScreen(true);
    expect(sent).toEqual([]);

    window = { visible: true, minimized: false };
    pictures.windowShown();
    pictures.windowShown();
    expect(sent).toEqual(['whole']);
  });

  it('gets nothing for a card, which then has its picture once the window shows again', () => {
    pictures.setTabOnScreen(false);
    window = { visible: false, minimized: false };
    change('a');
    expect(pictures.sendForCard()).toBe(false);
    expect(sent).toEqual([]);

    window = { visible: true, minimized: false };
    pictures.windowShown();
    expect(sent).toEqual([]);
    expect(pictures.sendForCard()).toBe(true);
  });

  it('gets the whole picture with the first change after it shows, should that come before it says so', () => {
    window = { visible: false, minimized: false };
    change('a');
    window = { visible: true, minimized: false };
    change('b');
    change('c');
    pictures.windowShown();
    expect(sent).toEqual(['whole', 'c']);
  });

  it('gets the picture on its own word that it shows, even while it still answers minimised', () => {
    window = { visible: true, minimized: true };
    change('a');
    pictures.windowShown();
    expect(sent).toEqual(['whole']);
  });

  it('gets nothing when it shows again and missed nothing', () => {
    change('a');
    window = { visible: false, minimized: false };
    window = { visible: true, minimized: false };
    pictures.windowShown();
    expect(sent).toEqual(['a']);
  });
});

describe('the sessions of a window that shows again', () => {
  it.each(['show', 'restore'])('all catch up on its %s event', (event) => {
    const listeners = new Map<string, () => void>();
    const caughtUp: string[] = [];
    const sessions = [{ windowShown: () => caughtUp.push('one') }];
    followWindow({ on: (name: string, listener: () => void) => listeners.set(name, listener) }, () => sessions);
    sessions.push({ windowShown: () => caughtUp.push('opened later') });

    listeners.get(event)!();
    expect(caughtUp).toEqual(['one', 'opened later']);
  });
});
