import { useMemo, useState, useRef } from "react";
import { useVaultStore } from "../../stores/vaultStore";
import type { CredentialMeta } from "../../types/credential";
import { loginCredentials, resolveCredentialType, CREDENTIAL_TYPES } from "../../types/credential";
import { CheckIcon, SearchIcon } from "../../lib/icons";
import { Tag, Dialog, DialogHeader, EmptyState, TextInput, cx } from "../ui";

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
      style={{ maxHeight: "60vh" }}
      layer="sync"
      closeOnScrim
      onClose={onClose}
      initialFocusRef={searchRef}
      layout="custom"
    >
      <DialogHeader />

      <div className="border-b border-divider px-4 pb-2">
        <TextInput
          ref={searchRef}
          leading={<SearchIcon size={16} />}
          placeholder="Search credentials"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        <button
          type="button"
          onClick={() => handleSelect(null)}
          {...(selectedId === null ? { "data-selected": "" } : {})}
          className={cx(
            "flex h-row-lg w-full items-center justify-between rounded-md px-3 text-left",
            selectedId === null ? "bg-selected text-ink" : "text-ink-secondary hover:bg-hover",
          )}
        >
          <span>None, use the entry's own login</span>
          {selectedId === null && <CheckIcon size={16} className="text-ink-secondary" />}
        </button>

        <div className="my-1 h-px bg-divider" />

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
  return (
    <button
      type="button"
      onClick={onSelect}
      {...(isSelected ? { "data-selected": "" } : {})}
      className={cx(
        "flex w-full items-start justify-between rounded-md px-3 py-2 text-left",
        isSelected ? "bg-selected text-ink" : "text-ink-secondary hover:bg-hover",
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-ink">{credential.name}</span>
          {credential.credential_type && type !== "generic" && <Tag>{CREDENTIAL_TYPES[type].label}</Tag>}
        </div>
        {(credential.username || credential.domain) && (
          <div className="flex items-center gap-3 font-mono text-meta text-ink-muted">
            {credential.username && <span className="truncate">{credential.username}</span>}
            {credential.domain && <span className="truncate">{credential.domain}</span>}
          </div>
        )}
        {credential.tags.length > 0 && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {credential.tags.map((tag) => (
              <Tag key={tag}>{tag}</Tag>
            ))}
          </div>
        )}
      </div>
      {isSelected && <CheckIcon size={16} className="ml-2 mt-0.5 shrink-0 text-ink-secondary" />}
    </button>
  );
}
