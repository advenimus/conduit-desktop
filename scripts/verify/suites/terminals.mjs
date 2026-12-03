// Many terminal tabs: the browser's WebGL context limit, idle cost, and sizes of tabs in the back.

import path from 'node:path';

const PASSWORD = 'verify-terminals-pw-1';
const TABS = 25;
// Idle layout and style work with 25 tabs; it was about 125 ms a second while contexts churned.
const MAX_IDLE_LAYOUT_MS_PER_S = 20;
const TOO_MANY_CONTEXTS = /Too many active WebGL contexts/;

async function idleCost(ui, cdp, ms) {
  const read = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const a = await read();
  await ui.sleep(ms);
  const b = await read();
  const secs = b.Timestamp - a.Timestamp;
  const perSec = (key) => ((b[key] - a[key]) * 1000) / secs;
  return { taskMs: perSec('TaskDuration'), layoutMs: perSec('LayoutDuration') + perSec('RecalcStyleDuration') };
}

function bringToFront(device, sessionId) {
  return device.page.evaluate(async (id) => {
    const { useLayoutStore, getAllLeaves } = await import('/src/stores/layoutStore.ts');
    const layout = useLayoutStore.getState();
    const leaf = getAllLeaves(layout.root).find((l) => l.sessionIds.includes(id));
    layout.setActiveSessionInPane(leaf.id, id);
  }, sessionId);
}

/** The tab's terminal draws with a live WebGL context and its screen holds the shell's prompt. */
function drawnInFront(device, sessionId) {
  return device.page.evaluate(async (id) => {
    const { terminalScreenLines } = await import('/src/components/sessions/TerminalView.tsx');
    const host = [...document.querySelectorAll('[data-cv-driven-session]')].find((el) => el.getAttribute('data-cv-driven-session') === id);
    const xterm = host?.querySelector('.xterm');
    if (!xterm || xterm.getClientRects().length === 0) return false;
    const contexts = [...xterm.querySelectorAll('canvas')].map((c) => c.getContext('webgl2')).filter(Boolean);
    const text = (terminalScreenLines(id, 50) ?? []).join('').trim();
    return contexts.length === 1 && !contexts[0].isContextLost() && text.length > 0;
  }, sessionId);
}

async function shellSize(agent, sessionId) {
  const res = await agent.callToolRaw('terminal_execute', { connection_id: sessionId, command: 'echo "SIZE $(tput cols)x$(tput lines)"' });
  return (res.text.match(/SIZE \d+x\d+/g) ?? []).at(-1);
}

async function manyTabs(ctx) {
  const { flows, ui } = ctx;
  const device = await ctx.launchDevice('tm1');
  const consoleLines = [];
  device.page.on('console', (m) => consoleLines.push(m.text()));
  await flows.enterLocalMode(device);
  await flows.createVault(device, path.join(ctx.cloudDir, 'Terminals.conduit'), PASSWORD);

  const shells = await device.page.evaluate(async (count) => {
    const { useSessionStore } = await import('/src/stores/sessionStore.ts');
    const ids = [];
    for (let i = 0; i < count; i++) {
      ids.push(await useSessionStore.getState().createLocalShell());
      await new Promise((r) => setTimeout(r, 200));
    }
    return ids;
  }, TABS);
  ctx.checkEqual(shells.length, TABS, `${TABS} local shell tabs open`);
  // A lost WebGL context is reported 3 s after the browser takes it.
  await ui.sleep(4000);
  ctx.step(`opened ${TABS} local shell tabs`);

  const cdp = await device.page.context().newCDPSession(device.page);
  await cdp.send('Performance.enable');
  const idle = await idleCost(ui, cdp, 5000);
  ctx.step(`idle with ${TABS} tabs: ${idle.taskMs.toFixed(1)} ms of work and ${idle.layoutMs.toFixed(1)} ms of layout a second`);
  ctx.check(idle.layoutMs < MAX_IDLE_LAYOUT_MS_PER_S, `idle layout stays under ${MAX_IDLE_LAYOUT_MS_PER_S} ms a second: ${idle.layoutMs.toFixed(1)}`);
  await ctx.shot(device, 'twenty-five-tabs');

  for (const id of shells) {
    await bringToFront(device, id);
    await ctx.waitFor(() => drawnInFront(device, id), { timeoutMs: 5000, intervalMs: 100, label: `tab ${id.slice(0, 8)} draws in front` });
  }
  ctx.step(`each of the ${TABS} tabs draws with WebGL when brought to the front`);
  const lost = consoleLines.filter((l) => TOO_MANY_CONTEXTS.test(l));
  ctx.checkEqual(lost, [], 'the browser never takes a WebGL context away');

  const agent = await ctx.connectMcp(device);
  const { session_id: agentShell } = await agent.callTool('local_shell_create', {});
  await ctx.waitFor(() => drawnInFront(device, agentShell), { timeoutMs: 10_000, intervalMs: 200, label: "the agent's shell draws in front" });
  const inFront = await shellSize(agent, agentShell);
  await bringToFront(device, shells[0]);
  await ui.sleep(1000);
  const inBack = await shellSize(agent, agentShell);
  ctx.checkEqual(inBack, inFront, "the agent's shell keeps its size while its tab is in the back");
  ctx.step(`the agent's shell is ${inFront} in front and ${inBack} in the back`);
  await agent.close();
}

export default {
  id: 'terminals',
  title: 'Terminal tabs',
  scenarios: [
    {
      id: 'many-tabs',
      title: `${TABS} terminal tabs: each draws when brought to the front, idle stays cheap, and a shell in a tab in the back keeps its size`,
      needsBackend: false,
      run: manyTabs,
    },
  ],
};
