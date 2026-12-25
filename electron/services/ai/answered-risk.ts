/** What a question about a risky command was asked about, and what is checked again once it is answered. */
export interface CheckedRisk {
  /** The risky command, whole; null when there is none. */
  readonly riskyText: string | null;
  /** What agents had sent into its session by then (TypedLines.inputs). */
  readonly inputs: number;
}

/** A yes covers the command it showed, and only while no agent sent anything else into its session. */
export function answerCovers(asked: CheckedRisk, now: CheckedRisk): boolean {
  if (now.riskyText !== asked.riskyText) return false;
  return now.riskyText === null || now.inputs <= asked.inputs;
}
