import { createCodexStandIn as create, type CodexStandIn as StandIn, type CodexStandInOptions, type StandInState } from '../../../../../scripts/provider-stand-ins/stand-in.mjs';

export { standInProcesses } from '../../../../../scripts/provider-stand-ins/stand-in.mjs';

/** One entry of the Codex stand-in's log: the JSON-RPC message as it was sent, read field by field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests read the logged JSON as they find it
export type CodexLogEntry = Record<string, any>;

export interface CodexStandIn extends Omit<StandIn, 'state'> {
  state(): Omit<StandInState, 'log'> & { log: CodexLogEntry[] };
}

export const createCodexStandIn = create as (options: CodexStandInOptions) => CodexStandIn;
