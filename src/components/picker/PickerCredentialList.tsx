import { useState, useEffect, useRef, useMemo } from "react";
import type { PickerCredential } from "./pickerCredential";
import { loginCredentials, resolveCredentialType, CREDENTIAL_TYPES } from "../../types/credential";
import { SearchIcon } from "../../lib/icons";
import { Badge, ListRow, TextInput } from "../ui";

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
      {/* Search bar */}
      <div className="shrink-0 border-b border-divider px-3 py-2">
        <TextInput
          ref={searchRef}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search credentials..."
          leading={<SearchIcon size={16} />}
        />
      </div>

      {/* Credential list */}
      {filtered.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-body text-ink-muted">
          {search ? "No matches" : "No credentials"}
        </div>
      ) : (
        <div ref={listRef} className="flex-1 overflow-y-auto p-1">
          {filtered.map((cred, i) => (
            <CredentialRow
              key={`${cred.vaultId}:${cred.id}`}
              credential={cred}
              selected={i === selectedIndex}
              onClick={() => onSelect(cred.id, cred.vaultId)}
              onMouseEnter={() => setSelectedIndex(i)}
            />
          ))}
        </div>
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
  const hasAccount = Boolean(credential.username || credential.domain);

  return (
    <ListRow
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      selected={selected}
      meta={
        <>
          {type !== "generic" && <Badge>{CREDENTIAL_TYPES[type].label}</Badge>}
          <span data-cv-picker-vault="" className="max-w-32 truncate text-ink-muted" title={`In ${credential.vaultName}`}>
            {credential.vaultName}
          </span>
        </>
      }
      description={hasAccount ? <AccountLine credential={credential} /> : undefined}
      detail={tags.length > 0 ? <TagLine tags={tags} /> : undefined}
    >
      <span className="text-ink">{credential.name}</span>
    </ListRow>
  );
}

function AccountLine({ credential }: { credential: PickerCredential }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {credential.username && <span className="truncate">{credential.username}</span>}
      {credential.username && credential.domain && <span className="text-ink-muted">·</span>}
      {credential.domain && <span className="truncate">{credential.domain}</span>}
    </span>
  );
}

function TagLine({ tags }: { tags: string[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <Badge key={tag} className="rounded-full">
          #{tag}
        </Badge>
      ))}
    </span>
  );
}
