import type { ConflictVersion } from "../../types/sync";
import { formatDateTime, versionSourceLabel } from "./sync-copy";

/** "Office iMac, Mar 14, 5:24 AM": who saved a version, and when. In a narrow box it breaks between the two. */
export default function VersionCaption({ version }: { version: ConflictVersion }) {
  const who = versionSourceLabel(version.source);
  return (
    <p className="text-meta text-ink-muted wrap-break-word">
      {version.timeMs > 0 ? (
        <>
          {who}, <span className="whitespace-nowrap tabular-nums">{formatDateTime(version.timeMs)}</span>
        </>
      ) : (
        who
      )}
    </p>
  );
}
