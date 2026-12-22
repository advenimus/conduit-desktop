import { useAuthStore } from "../stores/authStore";
import { useTeamStore } from "../stores/teamStore";

/** On a team, or still in a team vault: an owner keeps those of a team that ended. */
export function useUsesTeamVaults(): boolean {
  const isTeamMember = useAuthStore((s) => s.isTeamMember);
  const inTeamVault = useTeamStore((s) => s.teamVaults.length > 0);
  return isTeamMember || inTeamVault;
}
