import { useTeamStore } from "../../stores/teamStore";
import { Button, Callout } from "@conduit/design-system";

/** Whether the list of team vaults is empty only because it could not be read. */
export const useTeamVaultsFailed = (): boolean => useTeamStore((s) => s.teamVaultsFailed && s.teamVaults.length === 0);

/** Says that the team vaults are missing because they could not be read, with Retry; nothing otherwise. */
export default function TeamVaultsFailed({ className }: { className?: string }) {
  const failed = useTeamVaultsFailed();
  const loadTeamVaults = useTeamStore((s) => s.loadTeamVaults);
  if (!failed) return null;
  return (
    <Callout
      data-cv-team-vaults-failed=""
      tone="danger"
      size="sm"
      className={className}
      actions={
        <Button size="sm" onClick={() => void loadTeamVaults()}>
          Retry
        </Button>
      }
    >
      Couldn't load your team vaults.
    </Callout>
  );
}
