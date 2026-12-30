import { invoke } from "./electron";
import { toast } from "../components/common/Toast";

/** Shows the note main left about the agent rules, once: from the start, or from a change that lasts only until Conduit quits. */
export async function showAgentRulesNote(): Promise<void> {
  try {
    const note = await invoke<{ title: string; message: string } | null>("agent_rules_note_take");
    if (note) toast.warning(note.title, { message: note.message, persistent: true });
  } catch (err) {
    console.warn("[agent-rules] could not read the note about the agent rules", err);
  }
}
