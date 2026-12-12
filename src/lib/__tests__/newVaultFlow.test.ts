import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("../../components/common/Toast", () => ({ toast: { error: toastError, success: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

const ipc = vi.hoisted(() => ({
  calls: [] as { channel: string; args: unknown }[],
  replies: {} as Record<string, unknown>,
  failing: new Set<string>(),
}));
vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

import { newVaultCreated, newVaultDismissed, startNewVault } from "../newVaultFlow";

const OFFER = { chatId: "chat-1", offerId: "offer-1" };
const PATH = "/vaults/My memories.conduit";

function stubIpc() {
  Object.assign(globalThis, {
    electron: {
      invoke: async (channel: string, args: unknown) => {
        ipc.calls.push({ channel, args });
        if (ipc.failing.has(channel)) throw new Error("It did not work.");
        return channel in ipc.replies ? ipc.replies[channel] : null;
      },
      on: () => () => undefined,
    },
  });
}
const called = (channel: string) => ipc.calls.filter((c) => c.channel === channel);

let unlockEvents = 0;
const countUnlock = () => void (unlockEvents += 1);

beforeEach(async () => {
  ipc.calls = [];
  ipc.failing.clear();
  ipc.replies = {
    vault_pick_file: PATH,
    vault_open: { filePath: PATH, exists: false },
    settings_get: { recent_vaults: [] },
    vault_is_network_path: false,
  };
  toastError.mockReset();
  unlockEvents = 0;
  stubIpc();
  document.addEventListener("conduit:unlock-vault", countUnlock);
  newVaultDismissed();
});

afterEach(() => document.removeEventListener("conduit:unlock-vault", countUnlock));

describe("making a new vault", () => {
  it("asks for the file, opens it and shows the create dialog, as before when nothing is asked for", async () => {
    await startNewVault();

    expect(called("vault_pick_file")[0]!.args).toEqual({ mode: "save" });
    expect(called("vault_open")).toHaveLength(1);
    expect(unlockEvents).toBe(1);
  });

  it("starts the file dialog with the name asked for", async () => {
    await startNewVault({ name: "My memories", memoryOffer: OFFER });
    expect(called("vault_pick_file")[0]!.args).toEqual({ mode: "save", defaultName: "My memories" });
  });

  it("does nothing more when the file dialog is cancelled", async () => {
    ipc.replies.vault_pick_file = null;
    await startNewVault({ name: "My memories", memoryOffer: OFFER });
    expect(called("vault_open")).toEqual([]);
    expect(unlockEvents).toBe(0);
  });
});

describe("a vault made from the memory card", () => {
  it("is reported to the app once it is created, with the file it was made in", async () => {
    await startNewVault({ name: "My memories", memoryOffer: OFFER });
    await newVaultCreated();

    expect(called("memory_offer_created")).toEqual([{ channel: "memory_offer_created", args: { ...OFFER, path: PATH } }]);
    await newVaultCreated();
    expect(called("memory_offer_created")).toHaveLength(1);
  });

  it("is not reported when its dialog is closed without creating it", async () => {
    await startNewVault({ name: "My memories", memoryOffer: OFFER });
    newVaultDismissed();
    await newVaultCreated();
    expect(called("memory_offer_created")).toEqual([]);
  });

  it("is not reported for a vault made another way", async () => {
    await startNewVault();
    await newVaultCreated();
    expect(called("memory_offer_created")).toEqual([]);
  });

  it("is not reported when the file chosen was already a vault, which only unlocks", async () => {
    ipc.replies.vault_open = { filePath: PATH, exists: true };
    await startNewVault({ name: "My memories", memoryOffer: OFFER });
    await newVaultCreated();
    expect(called("memory_offer_created")).toEqual([]);
  });

  it("tells the user when the app could not use the new vault, and does not throw", async () => {
    await startNewVault({ name: "My memories", memoryOffer: OFFER });
    ipc.failing.add("memory_offer_created");
    await newVaultCreated();
    expect(toastError).toHaveBeenCalledWith("Could not keep memories in the new vault", "It did not work.");
  });
});
