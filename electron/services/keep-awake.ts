/**
 * Keeps the computer from sleeping while agent work runs here, with or without a window: a chat's
 * reply in flight, a scheduled run's included, and a question it waits on, which a paired phone can
 * answer only while the computer is awake. The display may still sleep. Released as soon as the last
 * of that work ends. Chats with no reply running, open sessions and the phone's link alone keep
 * nothing awake: a host may sleep while paired.
 */

export interface PowerBlocker {
  start(type: 'prevent-app-suspension'): number;
  stop(id: number): void;
}

export interface KeepAwake {
  /** Reads whether work runs now and takes or lets go of the blocker to match. */
  update(): void;
  /** Lets go for good, at quit. */
  stop(): void;
}

export function keepAwakeWhile(blocker: PowerBlocker, working: () => boolean): KeepAwake {
  let held: number | null = null;
  let stopped = false;
  const release = () => {
    if (held === null) return;
    blocker.stop(held);
    held = null;
  };
  return {
    update() {
      if (stopped) return;
      if (working()) held ??= blocker.start('prevent-app-suspension');
      else release();
    },
    stop() {
      stopped = true;
      release();
    },
  };
}
