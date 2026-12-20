// One naming run on the user's own Codex: its own `codex app-server`, under a permission profile that
// may touch no file, with one ephemeral thread and one turn. Every raw model item is read as it comes
// and the first call of any kind (or any request Codex sends back) kills the process, so the reply is
// never used and nothing a call returned reaches the model again.

import { codexNamingChoice, codexNamingLaunchArgs, codexNamingStep, codexNamingThread, codexNamingThreadProblems, NamingRefused } from './chat-naming-commands.js';
import { CODEX_CLIENT_INFO } from '../ai/codex/codex-app-server.js';
import { CodexRpc } from '../ai/codex/codex-rpc.js';
import { NamingStopped, OneShotError, spawnProgram } from './chat-naming-run.js';
import type { ModelChoice } from './chat-events.js';
import { EFFORT_LEVELS, type ChatEffort } from './chat-effort.js';
import type { ServerRequestReply } from '../ai/codex/codex-server-requests.js';
import { stopProgram } from '../ai/providers/stop-program.js';

export interface CodexNaming {
  executable: string;
  env: Record<string, string>;
  /** The empty folder the run happens in. */
  cwd: string;
  /** The chat's first message. */
  text: string;
  /** The chat's own model and the models it was offered, for when Codex does not list its own. */
  chatModel: string | null;
  chatChoices: readonly ModelChoice[];
  timeoutMs: number;
}

const record = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const isEffort = (v: unknown): v is ChatEffort => typeof v === 'string' && (EFFORT_LEVELS as readonly string[]).includes(v);

function modelChoices(answer: unknown): ModelChoice[] {
  const data = record(answer).data;
  return (Array.isArray(data) ? data : []).flatMap((m) => {
    const model = record(m);
    return typeof model.model === 'string' && model.hidden !== true
      ? [{ value: model.model, label: model.model, efforts: (Array.isArray(model.supportedReasoningEfforts) ? model.supportedReasoningEfforts : []).map((e) => record(e).reasoningEffort).filter(isEffort) }]
      : [];
  });
}

/** The reply text, or null when the turn gave none; rejects when the run tried a tool, failed or ran past the limit. */
export function runCodexNaming({ executable, env, cwd, text, chatModel, chatChoices, timeoutMs }: CodexNaming): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const child = spawnProgram(executable, codexNamingLaunchArgs(), env, cwd);
    let reply: string | null = null;
    let settled = false;
    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      outcome();
      stopProgram(child);
    };
    const timer = setTimeout(() => finish(() => reject(new OneShotError(`it ran past ${timeoutMs} ms`))), timeoutMs);
    const rpc = new CodexRpc(child, {
      notification: (method, params) => {
        const step = codexNamingStep(method, params);
        if (step.kind === 'stop') finish(() => reject(new NamingStopped(step.why)));
        else if (step.kind === 'text') reply = step.text;
        else if (step.kind === 'done') finish(() => resolve(reply));
        else if (step.kind === 'failed') finish(() => resolve(null));
      },
      serverRequest: (method): ServerRequestReply => {
        finish(() => reject(new NamingStopped(`Codex asked "${method}"`)));
        return { error: { code: -32601, message: 'A naming run answers nothing' } };
      },
      exit: () => finish(() => reject(new OneShotError('Codex stopped'))),
    });
    const run = async () => {
      await rpc.request('initialize', { clientInfo: CODEX_CLIENT_INFO, capabilities: { experimentalApi: true, requestAttestation: false } });
      rpc.notify('initialized');
      const listed = modelChoices(
        await rpc.request('model/list', {}).catch((err: unknown) => {
          console.warn('[chats] Codex did not list its models for naming; the chat\'s own list is used', { name: err instanceof Error ? err.name : 'Error' });
          return null;
        }),
      );
      const { model, effort } = codexNamingChoice(listed.length > 0 ? listed : chatChoices, chatModel);
      const userMcpServers = Object.keys(record(record(record(await rpc.request('config/read', { includeLayers: false, cwd })).config).mcp_servers));
      const started = await rpc.request('thread/start', codexNamingThread({ cwd, model, effort, userMcpServers }));
      const problems = codexNamingThreadProblems(started);
      if (problems.length > 0) throw new NamingRefused(problems.join('; '));
      await rpc.request('turn/start', { threadId: String(record(record(started).thread).id), input: [{ type: 'text', text, text_elements: [] }] });
    };
    run().catch((err: unknown) => finish(() => reject(err instanceof Error ? err : new OneShotError(String(err)))));
  });
}
