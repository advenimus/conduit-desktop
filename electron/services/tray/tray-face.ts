// How the tray shows its status on each system. Only macOS has a title beside the icon, so elsewhere
// the waiting count lives in the tooltip. Linux desktops show only a menu set on the icon (Electron
// cannot pop one up there). Windows keeps a left click for the window and pops the menu on a right click.

export interface TrayLike<M> {
  setTitle(title: string): void;
  setToolTip(toolTip: string): void;
  setContextMenu(menu: M): void;
  popUpContextMenu(menu?: M): void;
  on(event: 'right-click', listener: () => void): unknown;
  isDestroyed(): boolean;
}

export interface TrayView<M> {
  readonly title: string;
  readonly toolTip: string;
  readonly menu: M;
}

export function trayFace<M>(tray: TrayLike<M>, platform: NodeJS.Platform): { show(view: TrayView<M>): void } {
  if (platform === 'win32') {
    let latest: M | null = null;
    tray.on('right-click', () => {
      if (latest !== null) tray.popUpContextMenu(latest);
    });
    return {
      show(view) {
        if (tray.isDestroyed()) return;
        tray.setToolTip(view.toolTip);
        latest = view.menu;
      },
    };
  }
  return {
    show(view) {
      // Quitting destroys the tray first; what it then closes still reports changes.
      if (tray.isDestroyed()) return;
      if (platform === 'darwin') tray.setTitle(view.title);
      tray.setToolTip(view.toolTip);
      tray.setContextMenu(view.menu);
    },
  };
}
