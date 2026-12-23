// What a new chat is told ahead of the user's first message: the asset it is about, or that it is a
// run of a scheduled chat. Pure: no Node or DOM imports, so both sides share it.

export type ChatContext =
  | {
      kind: 'asset';
      asset: { id: string; name: string; type: string };
      vault: { id: string; name: string };
    }
  /** Only the main process's scheduler starts a chat with this; the window cannot send it. */
  | { kind: 'scheduled'; name: string };

const TYPE_NAMES: Readonly<Record<string, string>> = { ssh: 'SSH', rdp: 'RDP', vnc: 'VNC', web: 'web', command: 'command' };

/** A name from a vault as one quoted line: it is data the agent reads, never text that reads as Conduit's. */
const quoted = (name: string): string => JSON.stringify(name.replace(/\s+/g, ' ').trim());

function preamble(context: ChatContext): string {
  if (context.kind === 'scheduled') {
    return [
      `Context from Conduit: this chat is a run of the scheduled chat ${quoted(context.name)}, started by itself on a timer.`,
      'The user may not be watching. When an action needs their OK, Conduit asks them and the run waits for the answer.',
      'The instructions they saved follow.',
    ].join(' ');
  }
  const type = TYPE_NAMES[context.asset.type] ?? context.asset.type;
  return [
    `Context from Conduit: this chat is about the asset ${quoted(context.asset.name)} (${type}, entry id ${context.asset.id})`,
    `in the vault ${quoted(context.vault.name)} (vault id ${context.vault.id}).`,
    'Nothing has been done on it yet. Wait for my request below before you act on it.',
  ].join(' ');
}

/** The first message as the provider gets it: the context, then the user's own words. */
export function withContext(context: ChatContext, text: string): string {
  return `${preamble(context)}\n\n${text}`;
}

/** The context as the user sees it on their first message. */
export function contextLabel(context: ChatContext): string {
  if (context.kind === 'scheduled') return `Scheduled run of ${context.name}`;
  return `About ${context.asset.name} in ${context.vault.name}`;
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const fieldsOf = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const BAD = 'The chat context is not one Conduit knows.';

/** A context sent from the window, checked and copied field by field. */
export function parseChatContext(raw: unknown): ChatContext {
  const c = fieldsOf(raw);
  if (c.kind !== 'asset') throw new Error(BAD);
  const asset = fieldsOf(c.asset);
  const vault = fieldsOf(c.vault);
  if (![asset.id, asset.name, asset.type, vault.id, vault.name].every(isText)) throw new Error(BAD);
  return {
    kind: 'asset',
    asset: { id: asset.id as string, name: asset.name as string, type: asset.type as string },
    vault: { id: vault.id as string, name: vault.name as string },
  };
}
