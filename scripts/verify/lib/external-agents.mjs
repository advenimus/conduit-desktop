// An outside program using Conduit's tools. The harness starts the MCP server itself, the way an
// agent installed on the computer does, so the app neither started it nor handed it anything.

import { parentPid } from './proc.mjs';

export const EXTERNAL_AGENT_NAME = 'verify-external-agent';

/**
 * Connects an outside program to `device` (it must be running) under the MCP client name `name`,
 * which the app shows as the agent's name. Returns the ctx.connectMcp client plus `name`; it is
 * closed when the scenario ends.
 */
export async function connectExternalAgent(ctx, device, { name = EXTERNAL_AGENT_NAME } = {}) {
  const agent = await ctx.connectMcp(device, { clientName: name });
  ctx.step(`outside program "${name}" connected to ${device.name} (MCP server pid ${agent.serverPid})`);
  return { ...agent, name };
}

/** Who started the agent's MCP server: 'harness' (an outside program), 'app' (the device itself), or 'other (<ppid>)'. */
export async function startedBy(device, agent) {
  const ppid = await parentPid(agent.serverPid);
  if (ppid === process.pid) return 'harness';
  if (ppid === device.pid) return 'app';
  return `other (${ppid})`;
}
