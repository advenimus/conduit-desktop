import { useState } from "react";
import { Button, Callout, IconSlot, ListRow } from "@conduit/design-system";
import { invoke } from "../../../lib/electron";
import { openDashboardForEntry } from "../../../lib/openDashboard";
import { bringVaultToFront } from "../../../lib/vaultFront";
import { useSyncStore } from "../../../stores/syncStore";
import { PASSWORD_AGE_LIST_LIMIT, type AttentionAction, type AttentionItem } from "../../../types/dashboard";
import type { EntryMeta } from "../../../types/entry";
import EntryTypeChip from "../../entries/EntryTypeChip";
import { formatAge } from "./attention";
import HomeSection from "./HomeSection";
import type { Attention } from "./useAttention";

/** The entry's vault comes to front, then its info tab opens. */
async function openHomeEntryInfo(entryId: string, vaultId: string | undefined): Promise<void> {
  await bringVaultToFront(vaultId);
  openDashboardForEntry(entryId);
}

function runAction(action: AttentionAction, vaultId: string | undefined): void {
  switch (action) {
    case "review-sync":
      useSyncStore.getState().openView({ kind: "review", row: null });
      return;
    case "open-sync-settings":
      document.dispatchEvent(new CustomEvent("conduit:settings", { detail: { tab: "sync", vaultId } }));
      return;
    case "open-backup-settings":
      document.dispatchEvent(new CustomEvent("conduit:settings", { detail: { tab: "backup", vaultId } }));
      return;
    case "see-plans":
      invoke("auth_open_pricing").catch((err) => console.warn("[home] auth_open_pricing failed:", err));
      return;
    case "show-passwords":
      return;
  }
}

interface PasswordListProps {
  entryIds: readonly string[];
  entries: readonly EntryMeta[];
  setAt: ReadonlyMap<string, string>;
  vaultId?: string;
}

function PasswordList({ entryIds, entries, setAt, vaultId }: PasswordListProps) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const listed = entryIds.flatMap((id) => {
    const entry = byId.get(id);
    return entry ? [entry] : [];
  });
  const now = Date.now();
  const more = listed.length - PASSWORD_AGE_LIST_LIMIT;
  return (
    <>
      {listed.slice(0, PASSWORD_AGE_LIST_LIMIT).map((entry) => (
        <ListRow
          key={entry.id}
          size="lg"
          leading={<EntryTypeChip entry={entry} />}
          meta={setAt.has(entry.id) ? `${formatAge(setAt.get(entry.id)!, now)} old` : undefined}
          onClick={() => void openHomeEntryInfo(entry.id, vaultId)}
        >
          {entry.name}
        </ListRow>
      ))}
      {more > 0 && <p className="px-2 py-1.5 text-meta text-ink-muted">And {more} more</p>}
    </>
  );
}

/** A failure's red mark in the amber row. The class given places it; its color is the mark's own. */
function FailedMark({ className }: { className?: string }) {
  return (
    <span className={className}>
      <IconSlot icon="alertCircle" className="text-danger" />
    </span>
  );
}

function AttentionRow({ item, attention }: { item: AttentionItem; attention: Attention }) {
  const [showList, setShowList] = useState(false);
  const isPasswords = item.action === "show-passwords";
  const vaultId = item.vault?.id;
  return (
    <Callout
      wide
      data-attention={item.kind}
      tone="warning"
      icon={item.tone === "danger" ? FailedMark : undefined}
      title={
        <>
          {item.vault && attention.namesVaults && <span data-attention-vault="">{item.vault.name}: </span>}
          {item.title}
        </>
      }
      actions={
        item.action && (
          <Button aria-expanded={isPasswords ? showList : undefined} onClick={() => (isPasswords ? setShowList((v) => !v) : runAction(item.action!, vaultId))}>
            {isPasswords && showList ? "Hide entries" : item.actionLabel}
          </Button>
        )
      }
      details={
        isPasswords && showList && item.entryIds && (
          <PasswordList entryIds={item.entryIds} entries={attention.entriesOf(vaultId)} setAt={attention.passwordsSetAt(vaultId)} vaultId={vaultId} />
        )
      }
    >
      {item.detail}
    </Callout>
  );
}

/** Needs attention over every open vault: one amber notice per item, with a red mark on what failed. Gone when there is nothing. */
export default function AttentionCard({ attention }: { attention: Attention }) {
  if (attention.items.length === 0) return null;
  return (
    <HomeSection title="Needs attention" titleHidden>
      <div className="flex flex-col gap-2">
        {attention.items.map((item) => (
          <AttentionRow key={`${item.vault?.id ?? "account"}:${item.kind}`} item={item} attention={attention} />
        ))}
      </div>
    </HomeSection>
  );
}
