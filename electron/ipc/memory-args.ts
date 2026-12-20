/** The plain arguments the window sends to the memory channels (system boundary). */

export const fieldsOf = (raw: unknown): Record<string, unknown> => (raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {});

/** A non-empty text argument; `problem` is the refusal when it is missing. */
export function textArg(raw: unknown, key: string, problem = `${key} is required.`): string {
  const value = fieldsOf(raw)[key];
  if (typeof value !== 'string' || value === '') throw new Error(problem);
  return value;
}
