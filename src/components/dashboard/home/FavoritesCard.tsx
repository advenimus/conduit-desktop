import { useMemo } from "react";
import { Card, ListRow, SectionHeader } from "../../ui";
import { EntryIcon, EntryRowActions, openHomeEntry, typeLabel } from "./entryDisplay";
import { useHomeVaults, vaultLabel } from "./homeVaults";

/** Favorites (docs/DASHBOARD.md 4.5) of every open vault: a click opens, like Recently connected; hidden without favorites. */
export default function FavoritesCard() {
  const homeVaults = useHomeVaults();
  const favorites = useMemo(
    () => homeVaults.flatMap((h) => h.entries.filter((e) => e.is_favorite).map((entry) => ({ entry, vaultId: h.vault.id }))),
    [homeVaults],
  );
  if (favorites.length === 0) return null;
  return (
    <Card>
      <SectionHeader title="Favorites" />
      <div className="space-y-px">
        {favorites.map(({ entry, vaultId }) => {
          const vaultName = vaultLabel(homeVaults, vaultId);
          return (
            <ListRow
              key={`${vaultId}:${entry.id}`}
              leading={<EntryIcon entry={entry} />}
              meta={vaultName ? `${typeLabel(entry.entry_type)} · ${vaultName}` : typeLabel(entry.entry_type)}
              onClick={() => void openHomeEntry(entry, vaultId)}
              trailingOverlay
              trailing={<EntryRowActions entryId={entry.id} vaultId={vaultId} />}
            >
              {entry.name}
            </ListRow>
          );
        })}
      </div>
    </Card>
  );
}
