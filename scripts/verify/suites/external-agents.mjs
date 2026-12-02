// Programs outside Conduit that use its tools over MCP. The harness starts each one itself, so the
// app neither started it nor handed it anything.

import { connectExternalAgent, startedBy } from '../lib/external-agents.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';

const PASSWORD = 'verify-external-password-1';

function processGone(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return err.code === 'ESRCH';
  }
}

async function outsideProgramConnects(ctx) {
  const { flows } = ctx;
  const device = await ctx.launchDevice('xa1');
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'xa1'), PASSWORD);
  const entry = await flows.addEntry(device, { name: 'xa1 web server', host: '10.70.0.1' });
  const agent = await connectExternalAgent(ctx, device);

  ctx.checkEqual(await startedBy(device, agent), 'harness', 'the MCP server was started by the outside program, not by the app');
  const names = (await agent.listTools()).map((t) => t.name);
  ctx.check(names.includes('entry_list'), `the outside program lists the vault tools (${names.length} tools)`);
  const listed = await agent.callTool('entry_list', {});
  ctx.check(JSON.stringify(listed).includes(entry.name), `entry_list from outside sees the vault: ${JSON.stringify(listed).slice(0, 200)}`);
  ctx.step(`outside program used the vault tools (${names.length} tools)`);

  await agent.close();
  await ctx.waitFor(() => processGone(agent.serverPid), { timeoutMs: 10_000, label: 'the outside program\'s MCP server exits when it disconnects' });
  ctx.step('outside program disconnected; its MCP server exited');
}

export default {
  id: 'external-agents',
  title: 'Programs outside Conduit using its tools',
  scenarios: [
    { id: 'outside-program-connects', title: 'An outside program connects over MCP, uses the vault tools and leaves nothing running', needsBackend: false, run: outsideProgramConnects },
    { id: 'switch-off-refuses', title: 'With "Allow external agents" off an outside program is refused with the message; on, it connects; off again, it is refused', pending: 'needs the "Allow external agents" switch' },
    { id: 'one-mode-for-all', title: 'With the switch on, one approval mode covers every external agent and starts at Ask for changes', pending: 'needs the external agent approval mode' },
  ],
};
