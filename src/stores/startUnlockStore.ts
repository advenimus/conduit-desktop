import { create } from "zustand";
import { invoke } from "../lib/electron";
import { biometricName } from "../lib/biometric-copy";
import { errorText } from "../lib/errorText";
import { useEntryStore } from "./entryStore";
import { useVaultStore } from "./vaultStore";
import { classifyUnlockError } from "./vault-unlock-errors";

/** A trusted vault on the start unlock prompt (mirrors electron/ipc/start-unlock-rules.ts). */
export interface StartUnlockVault {
  readonly vaultId: string;
  readonly name: string;
  readonly path: string;
  readonly touchId: boolean;
  readonly open: boolean;
}

interface StartUnlockResult {
  readonly vaultId: string;
  readonly opened: boolean;
  readonly error: string | null;
}

interface StartUnlockReply {
  readonly results: readonly StartUnlockResult[];
  readonly vaults: readonly StartUnlockVault[];
}

const FINISH_ELSEWHERE = "Open it from the vault list to finish.";

interface StartUnlockState {
  /** The prompt's vaults while it shows; null when it does not. */
  vaults: readonly StartUnlockVault[] | null;
  /** Why a vault did not open, by vault id; the key "" holds an error of the Touch ID (or Windows Hello) prompt. */
  errors: Readonly<Record<string, string>>;
  busy: boolean;
  touchId: () => Promise<void>;
  password: (vaultId: string, password: string) => Promise<void>;
  skip: () => Promise<void>;
}

/** A structured open error (in use elsewhere, changed elsewhere) needs the unlock dialog's own handling. */
function shownError(error: string): string {
  const { payload, message } = classifyUnlockError(new Error(error), "Conduit couldn't open this vault.");
  return payload !== null ? FINISH_ELSEWHERE : (message ?? FINISH_ELSEWHERE);
}

/** With nothing in front yet, the first vault the prompt opened comes to front. */
async function bringToFront(opened: readonly string[]): Promise<void> {
  if (opened.length === 0) return;
  const vault = useVaultStore.getState();
  await vault.refreshOpenVaults();
  const now = useVaultStore.getState();
  if (!now.showVaultHub && now.isUnlocked) return;
  const id = opened.find((o) => now.openVaults.some((v) => v.id === o)) ?? null;
  if (id === null) return;
  if (now.activeVaultId !== id) await vault.activateVault(id);
  useEntryStore.getState().loadAll();
  useVaultStore.getState().setShowVaultHub(false);
}

export const useStartUnlockStore = create<StartUnlockState>((set, get) => {
  const end = async () => {
    set({ vaults: null, errors: {}, busy: false });
    await invoke("start_unlock_end").catch(() => undefined);
  };

  const follow = async (reply: StartUnlockReply) => {
    const errors = { ...get().errors };
    for (const r of reply.results) {
      if (r.opened) delete errors[r.vaultId];
      else errors[r.vaultId] = shownError(r.error ?? "");
    }
    set({ vaults: reply.vaults, errors, busy: false });
    await bringToFront(reply.results.filter((r) => r.opened).map((r) => r.vaultId));
    if (reply.vaults.every((v) => v.open)) await end();
  };

  const run = async (call: () => Promise<StartUnlockReply>) => {
    if (get().busy) return;
    set({ busy: true });
    try {
      await follow(await call());
    } catch (err) {
      set({ busy: false, errors: { ...get().errors, "": errorText(err, `${biometricName()} didn't work. Type the passwords instead.`) } });
    }
  };

  return {
    vaults: null,
    errors: {},
    busy: false,
    touchId: () =>
      run(async () => {
        const { "": _, ...rest } = get().errors;
        set({ errors: rest });
        return invoke<StartUnlockReply>("start_unlock_touch_id");
      }),
    password: (vaultId, password) => run(() => invoke<StartUnlockReply>("start_unlock_password", { vaultId, password })),
    skip: end,
  };
});
