// The relay logs events with counts and close codes only: never a frame, a JWT, a session or a user.

export type LogFields = Record<string, number | string | boolean>;
export type Log = (event: string, fields?: LogFields) => void;

export const jsonLog: Log = (event, fields = {}) => {
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), event, ...fields })}\n`);
};

export const silentLog: Log = () => {};
