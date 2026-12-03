import { useState } from "react";
import { invoke } from "../../lib/electron";
import { errorText } from "../../lib/errorText";
import { useTeamStore } from "../../stores/teamStore";
import { toast } from "../common/Toast";
import { SettingsRow, Switch } from "../ui";

const WHAT_IT_DOES =
  "Lets members make this team's vaults trusted vaults: agents can then use them without anyone unlocking them, even with the window closed. Turning it off ends that trust on every computer.";

/** The team admin's switch for agent trust on the team's vaults; members see it read only. */
export default function TeamAgentTrustSetting() {
  const team = useTeamStore((s) => s.team);
  const isAdmin = useTeamStore((s) => s.myRole === "admin");
  const [busy, setBusy] = useState(false);
  if (team === null) return null;
  const allowed = team.agent_trust_allowed === true;

  const change = async (next: boolean) => {
    setBusy(true);
    try {
      await invoke("team_agent_trust_set", { teamId: team.id, allowed: next });
      const current = useTeamStore.getState().team;
      if (current?.id === team.id) useTeamStore.setState({ team: { ...current, agent_trust_allowed: next } });
      if (next) toast.success("Agent trust allowed", "Members can now trust this team's vaults for agents.");
      else toast.success("Agent trust turned off", "Trust on this team's vaults ends on every computer.");
    } catch (err) {
      toast.error("Couldn't change agent trust", errorText(err, "Try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsRow
      data-cv-team-agent-trust=""
      title="Agent trust"
      description={isAdmin ? WHAT_IT_DOES : `${WHAT_IT_DOES} Only a team admin can change this.`}
      toggle={<Switch checked={allowed} disabled={!isAdmin || busy} onChange={(next) => void change(next)} />}
    />
  );
}
