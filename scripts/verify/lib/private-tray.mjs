// The app still builds its own Electron menus. Only the status item stays off the desktop.
import { EventEmitter } from 'node:events';
export * from 'electron';

export class Tray extends EventEmitter {
  #destroyed = false;

  setContextMenu() {}
  popUpContextMenu() {}
  setToolTip() {}
  setTitle() {}
  setImage() {}

  getBounds() {
    // No icon to anchor to. The picker falls back to the centre of the screen.
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  isDestroyed() {
    return this.#destroyed;
  }

  destroy() {
    this.#destroyed = true;
    this.removeAllListeners();
  }
}
