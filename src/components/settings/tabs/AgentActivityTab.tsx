import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "../../../lib/electron";
import { HistoryIcon } from "../../../lib/icons";
import { toast } from "../../common/Toast";
import { Badge, Button, Callout, EmptyState, Select, type BadgeTone } from "../../ui";
import { HINT, SECTION_LABEL } from "../settings-styles";
import { formatDateTime } from "../../../lib/format";
import type {
  ActivityApproval,
  ActivityRecord,
  ActivityResult,
  AgentActivityRequest,
  AgentActivityResponse,
} from "../../../types/agentActivity";

export const ACTIVITY_PAGE = 50;
/** The filter value for actions taken with no vault open (NO_VAULT in action-log-query.ts). */
const NO_VAULT = "";
const ALL = "__all__";

const RESULTS: Readonly<Record<ActivityResult, { label: string; tone: BadgeTone }>> = {
  ran: { label: "Ran", tone: "success" },
  denied: { label: "Denied", tone: "warning" },
  failed: { label: "Failed", tone: "danger" },
  refused: { label: "Refused", tone: "neutral" },
};

const APPROVALS: Readonly<Record<ActivityApproval, string>> = {
  none_needed: "No approval needed",
  not_asked: "Not asked",
  once: "Allowed once",
  asset_in_chat: "Allowed for this asset in this chat",
  denied: "Denied by you",
  mode_ask: "Allowed by the Ask mode",
  mode_ask_for_changes: "Allowed by the Ask for changes mode",
  mode_full_auto: "Allowed by the Full auto mode",
};

export function agentLabel(agent: ActivityRecord["agent"]): string {
  const name = agent.name ?? "Unnamed program";
  if (agent.caller === "remote") return `${name} (paired phone)`;
  return agent.self_declared ? `${name} (self-declared)` : `${name} (started by Conduit)`;
}

function whereLabel(record: ActivityRecord): string {
  if (record.agent.caller === "remote") return "Chats";
  const vault = record.vault?.name ?? "No vault open";
  const asset = record.asset?.name;
  return asset ? `${vault}, ${asset}` : vault;
}

function ActivityRow({ record }: { record: ActivityRecord }) {
  const result = RESULTS[record.result];
  return (
    <li data-cv-activity-row="" className="space-y-0.5 border-b border-divider py-2 last:border-b-0">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-label text-ink">{record.tool}</span>
        <Badge tone={result.tone}>{result.label}</Badge>
        <span className="shrink-0 text-meta text-ink-muted tabular-nums">{formatDateTime(record.at)}</span>
      </div>
      <p data-cv-activity-agent="" className="truncate text-meta text-ink-secondary">
        {agentLabel(record.agent)} in {whereLabel(record)}
      </p>
      {record.summary && <p className="truncate font-mono text-meta text-ink-muted">{record.summary}</p>}
      <p className={HINT}>{APPROVALS[record.approval]}</p>
    </li>
  );
}

function StorageNotice({ data, onStartOver }: { data: AgentActivityResponse; onStartOver: () => void }) {
  if (data.status === "not_saved") {
    return (
      <Callout tone="warning">
        Agent activity can't be saved on this computer because its secure storage is not available. Activity is shown
        here until Conduit quits.
      </Callout>
    );
  }
  if (data.status === "unreadable") {
    return (
      <Callout tone="warning">
        <p>
          Agent activity saved earlier can't be read on this computer, so it is kept as it is. New activity is shown
          here until Conduit quits.
        </p>
        <Button className="mt-2" onClick={onStartOver}>
          Delete it and start a new log
        </Button>
      </Callout>
    );
  }
  return null;
}

export default function AgentActivityTab() {
  const [data, setData] = useState<AgentActivityResponse | null>(null);
  const [vaultId, setVaultId] = useState<string>(ALL);
  const [agent, setAgent] = useState<string>(ALL);
  const [offset, setOffset] = useState(0);

  const latest = useRef(0);
  const load = useCallback(async () => {
    const mine = ++latest.current;
    const request: AgentActivityRequest = {
      ...(vaultId === ALL ? {} : { vault_id: vaultId }),
      ...(agent === ALL ? {} : { agent }),
      offset,
      limit: ACTIVITY_PAGE,
    };
    try {
      const response = await invoke<AgentActivityResponse>("agent_activity_list", request);
      if (mine === latest.current) setData(response);
    } catch (err) {
      if (mine !== latest.current) return;
      console.error("[agent-activity] could not load", err);
      toast.error("Could not load agent activity");
    }
  }, [vaultId, agent, offset]);

  useEffect(() => {
    void load();
  }, [load]);

  const startOver = async () => {
    try {
      await invoke("agent_activity_start_over");
      toast.success("Started a new activity log");
      await load();
    } catch (err) {
      console.error("[agent-activity] could not start over", err);
      toast.error("Could not start a new activity log");
    }
  };

  const filter = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLSelectElement>) => {
    set(e.target.value);
    setOffset(0);
  };

  const page = data?.page;
  const items = page?.items ?? [];
  const total = page?.total ?? 0;

  return (
    <div data-cv-agent-activity="" className="space-y-3">
      <div>
        <h3 className={`${SECTION_LABEL} mb-1`}>Agent activity</h3>
        <p className={HINT}>
          What AI agents did with Conduit's tools on this computer. Kept encrypted on this computer for 90 days, never synced.
          Programs outside Conduit name themselves, so their names are marked self-declared. Paired phones are listed too.
        </p>
      </div>

      {data && <StorageNotice data={data} onStartOver={startOver} />}

      <div className="grid grid-cols-2 gap-2">
        <Select aria-label="Filter by vault" value={vaultId} onChange={filter(setVaultId)}>
          <option value={ALL}>All vaults</option>
          {page?.vaults.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
          <option value={NO_VAULT}>No vault open</option>
        </Select>
        <Select aria-label="Filter by agent" value={agent} onChange={filter(setAgent)}>
          <option value={ALL}>All agents</option>
          {page?.agents.map((a) => (
            <option key={a} value={a}>
              {a === "" ? "Unnamed program" : a}
            </option>
          ))}
        </Select>
      </div>

      {page && page.hiddenLocked > 0 && (
        <p className={HINT}>
          {page.hiddenLocked === 1 ? "1 action in a locked vault is hidden." : `${page.hiddenLocked} actions in locked vaults are hidden.`}{" "}
          Unlock a vault to see its activity.
        </p>
      )}
      {data && data.skipped > 0 && (
        <p className={HINT}>{data.skipped === 1 ? "1 saved action could not be read." : `${data.skipped} saved actions could not be read.`}</p>
      )}

      {data && items.length === 0 ? (
        <EmptyState
          icon={HistoryIcon}
          title="No agent activity to show"
          description="When an AI agent uses Conduit's tools, what it did shows here."
        />
      ) : (
        <ul>
          {items.map((r) => (
            <ActivityRow key={r.id} record={r} />
          ))}
        </ul>
      )}

      {total > ACTIVITY_PAGE && (
        <div className="flex items-center justify-between">
          <span className={HINT}>
            Showing {offset + 1} to {offset + items.length} of {total}
          </span>
          <div className="flex gap-2">
            <Button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - ACTIVITY_PAGE))}>
              Newer
            </Button>
            <Button disabled={offset + ACTIVITY_PAGE >= total} onClick={() => setOffset(offset + ACTIVITY_PAGE)}>
              Older
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
