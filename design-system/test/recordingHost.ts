import { setDesignHost, type HostFreezeReason } from "../host";

export interface HeldFreeze {
  readonly reason: HostFreezeReason;
  readonly label?: string;
}

/** Stands in for the app and shows what the parts hold right now. */
export interface RecordingHost {
  readonly freezes: () => ReadonlyArray<HeldFreeze>;
  readonly openDialogs: () => number;
}

export function installRecordingHost(): RecordingHost {
  let freezes: ReadonlyArray<HeldFreeze> = [];
  let dialogs: ReadonlyArray<symbol> = [];
  setDesignHost({
    holdFreeze: (reason, label) => {
      const held: HeldFreeze = { reason, label };
      freezes = [...freezes, held];
      return () => {
        freezes = freezes.filter((f) => f !== held);
      };
    },
    holdDialogOpen: () => {
      const held = Symbol("dialog");
      dialogs = [...dialogs, held];
      return () => {
        dialogs = dialogs.filter((d) => d !== held);
      };
    },
  });
  return { freezes: () => freezes, openDialogs: () => dialogs.length };
}
