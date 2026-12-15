import { useEffect, useState } from "react";
import type { EntryMeta } from "../../../types/entry";
import type { ReachabilityResult } from "../../../types/dashboard";
import { Tag, Button, Spinner } from "../../ui";
import { DetailRow } from "../EntryDetailParts";
import { formatRelativeTime } from "../relativeTime";
import { reachabilityHint, reachabilityText } from "../reachability/reachabilityCopy";
import { expectedPort } from "../reachability/reachabilityTarget";
import { useReachability } from "../reachability/useReachability";

const RELATIVE_TICK_MS = 30_000;

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

function ResultLine({ result }: { result: ReachabilityResult }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), RELATIVE_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const text = reachabilityText(result);
  return (
    <span className="flex min-w-0 items-baseline gap-2">
      <Tag tone={text.tone} className="shrink-0 self-center">
        {text.badge}
      </Tag>
      <span className="min-w-0">
        {text.detail} {"·"} checked {lowerFirst(formatRelativeTime(result.checkedAt))}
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
    <div data-cv-reachability="" className="flex items-center">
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
      value={value}
      actions={
        <Button size="sm" disabled={busy} title={port !== null ? reachabilityHint(port) : undefined} onClick={() => void check(entry.id)}>
          {result ? "Check again" : "Check"}
        </Button>
      }
    />
  );
}
