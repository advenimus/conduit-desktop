// Quitting stops every running chat and closes every session, so the user is asked first, once, in the
// words the tray's Quit shows. Nothing running quits at once, and a quit the user already chose or the
// system forces (an update restart, a log out) is never held.

export interface QuitGuardDeps {
  /** What Quit would stop, or null when nothing runs. */
  readonly quitLine: () => string | null;
  /** Asks the user; true to go ahead and quit. */
  readonly confirm: (line: string) => Promise<boolean>;
  /** True once a quit was started on purpose, such as the update restart. */
  readonly isQuitting: () => boolean;
  /** Quits again once the user said yes. */
  readonly quit: () => void;
  /** The held quit does not go ahead: the user said no, or the question could not be shown. */
  readonly declined?: () => void;
}

export interface QuitGuard {
  /** Called first on every before-quit; true when it held the quit to ask. */
  hold(event: { preventDefault(): void }): boolean;
  /** Quits go through without a question from now on: the system is ending the session. */
  allowQuit(): void;
}

export function createQuitGuard(deps: QuitGuardDeps): QuitGuard {
  let confirmed = false;
  let asking = false;

  return {
    hold(event) {
      if (confirmed || deps.isQuitting()) return false;
      const line = deps.quitLine();
      if (line === null) return false;
      event.preventDefault();
      if (asking) return true;
      asking = true;
      void deps
        .confirm(line)
        .then((goAhead) => {
          if (!goAhead) {
            deps.declined?.();
            return;
          }
          confirmed = true;
          deps.quit();
        })
        .catch((err: unknown) => {
          console.error('[quit] the question before quitting failed', { name: err instanceof Error ? err.name : 'Error' });
          deps.declined?.();
        })
        .finally(() => {
          asking = false;
        });
      return true;
    },
    allowQuit() {
      confirmed = true;
    },
  };
}
