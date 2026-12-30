import { useEffect, useState } from "react";
import type { EntryMeta } from "../../../types/entry";
import type { ReachabilityResult } from "../../../types/dashboard";
import { Tag, Button, Spinner } from "@conduit/design-system";
import { DetailRow } from "../EntryDetailParts";
import { formatRelativeTimeInSentence } from "../relativeTime";
import { reachabilityHint, reachabilityText } from "../reachability/reachabilityCopy";
import { expectedPort } from "../reachability/reachabilityTarget";
import { useReachability } from "../reachability/useReachability";

const RELATIVE_TICK_MS = 30_000;

function ResultLine({ result }: { result: ReachabilityResult }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), RELATIVE_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const text = reachabilityText(result);
  return (
    // With less than 120px beside the word, what it means goes under it.
    <span className="flex min-w-0 flex-1 flex-wrap items-start gap-x-2 gap-y-0.5">
      <Tag tone={text.tone} className="shrink-0">
        {text.badge}
      </Tag>
      <span className="min-w-0 flex-[1_1_7.5rem]">
        <span className="block text-pretty">{text.detail}</span>
        <span className="block text-meta text-ink-muted tabular-nums">Checked {formatRelativeTimeInSentence(result.checkedAt)}</span>
      </span>
    </span>
  );
}

/** The "Reachable" row of the entry info tab (docs/DASHBOARD.md 6.1). How it checks is the Check button's tooltip. */
export default function ReachabilityRow({ entry }: { entry: EntryMeta }) {
  const { results, checking, check } = useReachability();
  const result = results[entry.id];
  const busy = checking.has(entry.id);
  const port = result?.port ?? expectedPort(entry);

  const value = (
    <div data-cv-reachability="" className="flex">
      {busy ? (
        <Spinner size={12} text="Checking..." />
      ) : result ? (
        <ResultLine result={result} />
      ) : (
        <span className="text-ink-muted">Not checked</span>
      )}
    </div>
  );

  return (
    <DetailRow
      label="Reachable"
      actions={
        // The list lets an icon button reach 4px over the edge; a button with a line of its own ends on it.
        <span className="mx-1 flex">
          <Button size="sm" disabled={busy} title={port !== null ? reachabilityHint(port) : undefined} onClick={() => void check(entry.id)}>
            {result ? "Check again" : "Check"}
          </Button>
        </span>
      }
    >
      {value}
    </DetailRow>
  );
}
