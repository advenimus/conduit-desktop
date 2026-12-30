import { useMemo } from "react";
import { cx, EntryCard } from "@conduit/design-system";
import { titleWhenCut } from "../../../lib/cutTitle";
import type { EntryMeta } from "../../../types/entry";
import EntryTypeChip from "../../entries/EntryTypeChip";
import HomeSection from "./HomeSection";
import { EntryRowActions, openHomeEntry, QuietFacts, useHomeAddress } from "./entryDisplay";
import { useHomeVaults, vaultLabel } from "./homeVaults";

interface Favorite {
  readonly entry: EntryMeta;
  readonly vaultId: string;
}

/** The favorites of every open vault, vault by vault and by name in each, in the tree's order of letters. */
export function useFavorites(): readonly Favorite[] {
  const homeVaults = useHomeVaults();
  return useMemo(
    () =>
      homeVaults.flatMap((h) =>
        h.entries
          .filter((e) => e.is_favorite)
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((entry) => ({ entry, vaultId: h.vault.id })),
      ),
    [homeVaults],
  );
}

/** An address and a vault's name need wider cards than an address alone. */
const COLUMNS = { addressAlone: "@md:grid-cols-2 @2xl:grid-cols-3", withVaultNames: "@2xl:grid-cols-2 @5xl:grid-cols-3" } as const;

/** Favorites of every open vault: a click opens, like Recently connected; hidden without favorites. */
export default function FavoritesCard() {
  const homeVaults = useHomeVaults();
  const addressOf = useHomeAddress();
  const favorites = useFavorites();
  if (favorites.length === 0) return null;
  return (
    <HomeSection title="Favorites">
      <div className={cx("grid auto-rows-fr grid-cols-1 gap-3.5", homeVaults.length > 1 ? COLUMNS.withVaultNames : COLUMNS.addressAlone)}>
        {favorites.map(({ entry, vaultId }) => {
          const address = addressOf(entry);
          const vaultName = vaultLabel(homeVaults, vaultId);
          return (
            <EntryCard
              key={`${vaultId}:${entry.id}`}
              name={
                <span data-home-name="" className="block truncate" onPointerEnter={titleWhenCut}>
                  {entry.name}
                </span>
              }
              description={(address || vaultName) && <QuietFacts address={address} vaultName={vaultName} keeps="vault" />}
              chip={<EntryTypeChip entry={entry} />}
              onClick={() => void openHomeEntry(entry, vaultId)}
              actions={<EntryRowActions entryId={entry.id} vaultId={vaultId} />}
            />
          );
        })}
      </div>
    </HomeSection>
  );
}
