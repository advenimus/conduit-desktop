import { invoke } from "./electron";
import { toast } from "../components/common/Toast";
import { useVaultStore } from "../stores/vaultStore";

/** A new vault made from the card in a chat that offers a personal vault for memories (spec M4.9). */
export interface MemoryOfferRef {
  chatId: string;
  offerId: string;
}

export interface NewVaultRequest {
  /** The name the file dialog starts with; it becomes the vault's name. */
  name?: string;
  memoryOffer?: MemoryOfferRef;
}

let pending: MemoryOfferRef | null = null;

/** The new vault flow: pick the file, open it, show the create dialog. */
export async function startNewVault(request: NewVaultRequest = {}): Promise<void> {
  pending = null;
  const store = useVaultStore.getState();
  const filePath = await store.pickVaultFile("save", request.name);
  if (!filePath) return;
  await store.openVault(filePath);
  // A file that was already a vault only unlocks: it is not the vault the card offered.
  if (request.memoryOffer && !useVaultStore.getState().vaultExists) pending = request.memoryOffer;
  document.dispatchEvent(new CustomEvent("conduit:unlock-vault"));
}

/** The create dialog made the vault: the card that asked for it makes it the memory home. */
export async function newVaultCreated(): Promise<void> {
  const offer = pending;
  pending = null;
  const path = useVaultStore.getState().currentVaultPath;
  if (!offer || !path) return;
  try {
    await invoke("memory_offer_created", { ...offer, path });
  } catch (err) {
    toast.error("Could not keep memories in the new vault", err instanceof Error ? err.message : String(err));
  }
}

/** The create dialog was closed without making the vault. */
export function newVaultDismissed(): void {
  pending = null;
}
