import { useState, useEffect, useRef, useMemo } from "react";
import type { PickerCredential } from "./pickerCredential";
import { loginCredentials, resolveCredentialType, CREDENTIAL_TYPES } from "../../types/credential";
import { SearchIcon } from "@conduit/design-system/icons";
import { EmptyState, Tag, ListRow, ScrollArea, TextInput } from "@conduit/design-system";
import EntryTypeChip from "../entries/EntryTypeChip";
import { loginChip, tipIfLong } from "./pickerCredential";

interface PickerCredentialListProps {
  credentials: PickerCredential[];
  onSelect: (id: string, vaultId: string) => void;
}

const MAX_TAGS = 3;

export default function PickerCredentialList({ credentials, onSelect }: PickerCredentialListProps) {
  const [search, setSearch] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Auto-focus search
  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  const filtered = useMemo(() => {
    const logins = loginCredentials(credentials);
    if (!search) return logins;
    const q = search.toLowerCase();
    return logins.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.username && c.username.toLowerCase().includes(q)) ||
        (c.domain && c.domain.toLowerCase().includes(q)) ||
        c.tags.some((t) => t.toLowerCase().includes(q)) ||
        c.vaultName.toLowerCase().includes(q)
    );
  }, [credentials, search]);

  // Reset selection when filter changes
  useEffect(() => {
    setSelectedIndex(0);
  }, [filtered.length, search]);

  // Scroll selected item into view
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const item = list.children[selectedIndex] as HTMLElement | undefined;
    item?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((i) => Math.min(i + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && filtered[selectedIndex]) {
      e.preventDefault();
      onSelect(filtered[selectedIndex].id, filtered[selectedIndex].vaultId);
    }
  };

  return (
    <div className="flex h-full flex-col" onKeyDown={handleKeyDown}>
      <div className="shrink-0 px-3 py-2.5">
        <TextInput
          ref={searchRef}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search credentials..."
          leading={<SearchIcon size={16} />}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center px-6 pb-12">
          {search ? (
            <EmptyState icon="search" title="No matches" description="Try a name, a user name, a domain or a tag." />
          ) : (
            <EmptyState icon="key" title="No credentials" description="Logins saved in an unlocked vault show up here." />
          )}
        </div>
      ) : (
        <ScrollArea ref={listRef} className="scroll-pb-3">
          {filtered.map((cred, i) => (
            <CredentialRow
              key={`${cred.vaultId}:${cred.id}`}
              credential={cred}
              selected={i === selectedIndex}
              onClick={() => onSelect(cred.id, cred.vaultId)}
              onMouseEnter={() => setSelectedIndex(i)}
            />
          ))}
        </ScrollArea>
      )}
    </div>
  );
}

interface CredentialRowProps {
  credential: PickerCredential;
  selected: boolean;
  onClick: () => void;
  onMouseEnter: () => void;
}

function CredentialRow({ credential, selected, onClick, onMouseEnter }: CredentialRowProps) {
  const type = resolveCredentialType(credential.credential_type);
  const tags = credential.tags.slice(0, MAX_TAGS);
  const hasFacts = Boolean(credential.username || credential.domain || tags.length > 0);

  return (
    <ListRow
      size="lg"
      wideInset
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      selected={selected}
      leading={<EntryTypeChip entry={loginChip(credential)} />}
      meta={
        <>
          {type !== "generic" && <Tag>{CREDENTIAL_TYPES[type].label}</Tag>}
          <span data-cv-picker-vault="" className="max-w-30 truncate normal-nums" title={`In ${credential.vaultName}`}>
            {credential.vaultName}
          </span>
        </>
      }
      description={
        hasFacts && (
          <span title={tipIfLong([credential.username, credential.domain, ...tags.map((tag) => `#${tag}`)].filter(Boolean).join(" "))}>
            <AccountLine credential={credential} />
            <TagLine tags={tags} />
          </span>
        )
      }
    >
      <span title={tipIfLong(credential.name)}>{credential.name}</span>
    </ListRow>
  );
}

function AccountLine({ credential }: { credential: PickerCredential }) {
  return (
    <>
      {credential.username && <span>{credential.username}</span>}
      {credential.username && credential.domain && <span className="mx-1.5">·</span>}
      {credential.domain && <span>{credential.domain}</span>}
    </>
  );
}

function TagLine({ tags }: { tags: string[] }) {
  return (
    <>
      {tags.map((tag) => (
        <span key={tag} className="ml-1.5 first:ml-0">
          #{tag}
        </span>
      ))}
    </>
  );
}
