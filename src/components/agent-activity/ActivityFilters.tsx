import type { ActivityKind, ActivityOutcome, ActivityProvider, AgentActivityResponse } from "../../types/agentActivity";
import { IconButton, SearchInput, SegmentedControl, Select } from "../ui";
import { KINDS, PROVIDERS } from "./activityLabels";

/** The vault filter for actions taken with no vault open (NO_VAULT in action-log-query.ts). */
export const NO_VAULT = "";
export const ALL = "__all__";

export type OutcomeChoice = "all" | ActivityOutcome | "asked";

export interface Filters {
  readonly search: string;
  readonly outcome: OutcomeChoice;
  readonly vaultId: string;
  readonly agent: string;
  readonly provider: ActivityProvider | typeof ALL;
  readonly kind: ActivityKind | typeof ALL;
  readonly chat: { readonly id: string; readonly label: string } | null;
}

export const NO_FILTERS: Filters = { search: "", outcome: "all", vaultId: ALL, agent: ALL, provider: ALL, kind: ALL, chat: null };

export function isFiltered(f: Filters): boolean {
  return JSON.stringify(f) !== JSON.stringify(NO_FILTERS);
}

const OUTCOME_OPTIONS: ReadonlyArray<{ value: OutcomeChoice; label: string }> = [
  { value: "all", label: "All" },
  { value: "allowed", label: "Allowed" },
  { value: "asked", label: "Asked" },
  { value: "denied", label: "Denied" },
  { value: "blocked", label: "Blocked" },
  { value: "failed", label: "Failed" },
];

interface FiltersProps {
  readonly value: Filters;
  readonly onChange: (next: Filters) => void;
  readonly page: AgentActivityResponse["page"] | undefined;
}

export function ActivityFilters({ value, onChange, page }: FiltersProps) {
  const set = <K extends keyof Filters>(key: K, v: Filters[K]) => onChange({ ...value, [key]: v });
  return (
    <div data-cv-activity-filters="" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          value={value.search}
          onChange={(v) => set("search", v)}
          placeholder="Search"
          aria-label="Search agent activity"
          wrapperClassName="max-w-xs flex-1"
        />
        <SegmentedControl aria-label="Outcome" options={OUTCOME_OPTIONS} value={value.outcome} onChange={(v) => set("outcome", v)} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-44">
          <Select aria-label="Vault" value={value.vaultId} onChange={(e) => set("vaultId", e.target.value)}>
            <option value={ALL}>All vaults</option>
            {page?.vaults.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
            <option value={NO_VAULT}>No vault open</option>
          </Select>
        </span>
        <span className="w-44">
          <Select aria-label="Agent" value={value.agent} onChange={(e) => set("agent", e.target.value)}>
            <option value={ALL}>All agents</option>
            {page?.agents.map((a) => (
              <option key={a} value={a}>
                {a === "" ? "Unnamed program" : a}
              </option>
            ))}
          </Select>
        </span>
        <span className="w-36">
          <Select aria-label="Provider" value={value.provider} onChange={(e) => set("provider", e.target.value as Filters["provider"])}>
            <option value={ALL}>All providers</option>
            {(Object.keys(PROVIDERS) as ActivityProvider[]).map((p) => (
              <option key={p} value={p}>
                {PROVIDERS[p]}
              </option>
            ))}
          </Select>
        </span>
        <span className="w-36">
          <Select aria-label="Kind" value={value.kind} onChange={(e) => set("kind", e.target.value as Filters["kind"])}>
            <option value={ALL}>All kinds</option>
            {(Object.keys(KINDS) as ActivityKind[]).map((k) => (
              <option key={k} value={k}>
                {KINDS[k]}
              </option>
            ))}
          </Select>
        </span>
        {value.chat && (
          <span className="flex h-control items-center gap-1 rounded-md bg-selected pl-2 text-meta text-ink">
            <span className="max-w-56 truncate">Chat: {value.chat.label}</span>
            <IconButton icon="close" size="sm" label="Show every chat" onClick={() => set("chat", null)} />
          </span>
        )}
      </div>
    </div>
  );
}

/** The filters as the request sends them. */
export function queryOf(f: Filters) {
  return {
    ...(f.search.trim() ? { search: f.search.trim() } : {}),
    ...(f.outcome === "asked" ? { asked: true } : f.outcome !== "all" ? { outcome: f.outcome } : {}),
    ...(f.vaultId !== ALL ? { vault_id: f.vaultId } : {}),
    ...(f.agent !== ALL ? { agent: f.agent } : {}),
    ...(f.provider !== ALL ? { provider: f.provider } : {}),
    ...(f.kind !== ALL ? { kind: f.kind } : {}),
    ...(f.chat ? { chat_id: f.chat.id } : {}),
  };
}
