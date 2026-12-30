import { useMemo, useState, useRef } from "react";
import { useVaultStore } from "../../stores/vaultStore";
import type { CredentialMeta } from "../../types/credential";
import { loginCredentials, resolveCredentialType, CREDENTIAL_TYPES } from "../../types/credential";
import { CheckIcon, UserIcon } from "@conduit/design-system/icons";
import { Tag, Dialog, DialogHeader, EmptyState, ListRow, SearchInput } from "@conduit/design-system";
import { useEntryStore } from "../../stores/entryStore";
import EntryTypeChip from "../entries/EntryTypeChip";
import { titleWhenCut } from "../../lib/cutTitle";

interface CredentialPickerProps {
  selectedId: string | null;
  onSelect: (credentialId: string | null) => void;
  onClose: () => void;
}

export default function CredentialPicker({ selectedId, onSelect, onClose }: CredentialPickerProps) {
  const allCredentials = useVaultStore((s) => s.credentials);
  const credentials = useMemo(() => loginCredentials(allCredentials), [allCredentials]);
  const [searchQuery, setSearchQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const filteredCredentials = searchQuery
    ? credentials.filter(
        (c) =>
          c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          (c.username && c.username.toLowerCase().includes(searchQuery.toLowerCase())) ||
          (c.domain && c.domain.toLowerCase().includes(searchQuery.toLowerCase())) ||
          c.tags.some((t) => t.toLowerCase().includes(searchQuery.toLowerCase()))
      )
    : credentials;

  const handleSelect = (id: string | null) => {
    onSelect(id);
    onClose();
  };

  return (
    <Dialog
      open
      title="Choose a credential"
      width={448}
      short
      layer="sync"
      closeOnScrim
      onClose={onClose}
      initialFocusRef={searchRef}
      layout="custom"
    >
      <DialogHeader />

      <div className="shrink-0 px-4 pb-3">
        <SearchInput ref={searchRef} placeholder="Search credentials" value={searchQuery} onChange={setSearchQuery} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto border-t border-hairline p-1">
        <ListRow
          size="lg"
          wideInset
          selected={selectedId === null}
          onClick={() => handleSelect(null)}
          leading={
            <span className="flex size-chip-lg items-center justify-center text-ink-muted">
              <UserIcon size={16} />
            </span>
          }
          meta={selectedId === null && <CheckIcon size={16} className="text-ink-secondary" />}
        >
          None, use the entry's own login
        </ListRow>

        <div className="mx-3 my-1 border-t border-hairline" />

        {credentials.length === 0 ? (
          <EmptyState icon="key" title="No credentials yet" description="Add a credential entry in the vault to pick it here" />
        ) : filteredCredentials.length === 0 ? (
          <EmptyState icon="search" title="No matching credentials" />
        ) : (
          <div className="space-y-px">
            {filteredCredentials.map((cred) => (
              <CredentialOption
                key={cred.id}
                credential={cred}
                isSelected={selectedId === cred.id}
                onSelect={() => handleSelect(cred.id)}
              />
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}

function CredentialOption({
  credential,
  isSelected,
  onSelect,
}: {
  credential: CredentialMeta;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const type = resolveCredentialType(credential.credential_type);
  // The entry's own drawing and color, so it looks here as it does in the tree.
  const saved = useEntryStore((s) => s.entries.find((e) => e.id === credential.id));
  const chip = saved ?? { entry_type: "credential" as const, credential_type: type, icon: null, color: null };
  return (
    <ListRow
      size="lg"
      wideInset
      selected={isSelected}
      onClick={onSelect}
      leading={<EntryTypeChip entry={chip} />}
      description={
        (credential.username || credential.domain) && (
          // Names, not numbers: figures of one width would pull the hyphens of a name apart.
          <span className="flex items-center gap-3 normal-nums">
            {credential.username && (
              <span className="min-w-0 truncate" onPointerEnter={titleWhenCut}>
                {credential.username}
              </span>
            )}
            {credential.domain && (
              <span className="min-w-0 truncate" onPointerEnter={titleWhenCut}>
                {credential.domain}
              </span>
            )}
          </span>
        )
      }
      detail={
        credential.tags.length > 0 && (
          <span className="mt-0.5 flex flex-wrap items-center gap-1">
            {credential.tags.map((tag) => (
              <Tag key={tag}>{tag}</Tag>
            ))}
          </span>
        )
      }
      meta={isSelected && <CheckIcon size={16} className="text-ink-secondary" />}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate" onPointerEnter={titleWhenCut}>
          {credential.name}
        </span>
        {credential.credential_type && type !== "generic" && <Tag>{CREDENTIAL_TYPES[type].label}</Tag>}
      </span>
    </ListRow>
  );
}
