import { useState } from "react";
import { invoke } from "../../lib/electron";
import { errorText } from "../../lib/errorText";
import { useTeamStore } from "../../stores/teamStore";
import { toast } from "../common/Toast";
import { SettingsRow, Switch } from "../ui";

const WHAT_IT_DOES =
  "Lets the agents of vault editors and admins save memories in this team's vaults. Off, team memories still load in chats, but only people add or change them; an agent's save goes to its user's memory home.";

/** The team admin's switch for agents saving team memories; members see it read only. */
export default function TeamAgentMemorySetting() {
  const team = useTeamStore((s) => s.team);
  const isAdmin = useTeamStore((s) => s.myRole === "admin");
  const [busy, setBusy] = useState(false);
  if (team === null) return null;
  // A team made before the switch (null) is on.
  const allowed = team.agent_memory_allowed !== false;

  const change = async (next: boolean) => {
    setBusy(true);
    try {
      await invoke("team_agent_memory_set", { teamId: team.id, allowed: next });
      const current = useTeamStore.getState().team;
      if (current?.id === team.id) useTeamStore.setState({ team: { ...current, agent_memory_allowed: next } });
      if (next) toast.success("Agents can save team memories", "Editors' and admins' agents can now save memories in this team's vaults.");
      else toast.success("Agents can't save team memories", "An agent's save to this team's vaults now goes to its user's memory home.");
    } catch (err) {
      toast.error("Couldn't change team memory saves", errorText(err, "Try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsRow
      data-cv-team-agent-memory=""
      title="Agents can save team memories"
      description={isAdmin ? WHAT_IT_DOES : `${WHAT_IT_DOES} Only a team admin can change this.`}
      toggle={<Switch checked={allowed} disabled={!isAdmin || busy} onChange={(next) => void change(next)} />}
    />
  );
}
