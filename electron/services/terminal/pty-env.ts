export interface PtyEnvOptions {
  env?: Readonly<Record<string, string>>;
  /** False: the terminal gets `env` and nothing of this process's environment. Default true. */
  inheritEnv?: boolean;
}

export function ptyEnv(opts: PtyEnvOptions, parent: Record<string, string | undefined> = process.env): Record<string, string> {
  if (opts.inheritEnv === false) return { ...opts.env };
  return { ...(parent as Record<string, string>), ...opts.env };
}
