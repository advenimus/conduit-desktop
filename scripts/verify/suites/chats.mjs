// Native Claude and Codex chats, run on the provider stand-ins. Every scenario is wrapped in
// onProviderStandIns: a device launched without the stand-ins env fails the scenario before it starts,
// so no scenario ever runs the owner's real Claude Code or Codex or uses their plan. The runnable
// scenarios prove that plumbing; the chat checks are pending until the changes that build chats
// replace them with runs.

import { onProviderStandIns } from '../lib/chat-guard.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';
import { cancelSettings, openSettings } from '../lib/settings-flows.mjs';

const PASSWORD = 'verify-chats-password-1';
const PROVIDER_ROW = (program) => `[data-cv-settings] [data-cv-provider="${program}"]`;

const startLine = (s) => `${s.program} ${s.args.join(' ')}`;

function rowText(device, program) {
  return device.page.evaluate((css) => document.querySelector(css)?.innerText ?? null, PROVIDER_ROW(program));
}

/**
 * Settings, AI shows where each provider program is, its version against the tested one and, on
 * request, how it is signed in. Finding the programs starts neither; every start went to a stand-in.
 */
async function providerCheckOnStandIns(ctx) {
  const { flows } = ctx;
  const standIns = ctx.providerStandIns({ claude: ['ask-allow-deny'], codex: ['account-read-chatgpt'] });
  const device = await ctx.launchDevice('ch1', { env: standIns.env });
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'ch1'), PASSWORD);

  const found = await ctx.ui.invoke(device, 'engine_check_availability');
  ctx.checkEqual(found, { 'claude-code': true, codex: true }, 'the app finds Claude and Codex');
  ctx.checkEqual(await ctx.providerSpawns(device), [], 'finding the programs started neither of them');

  await openSettings(device, 'ai/agent');
  await ctx.ui.waitFor(async () => (await rowText(device, 'codex'))?.includes('Sign-in not checked yet'), { label: 'the install check in Settings, AI' });
  const installed = { claude: await rowText(device, 'claude'), codex: await rowText(device, 'codex') };
  ctx.check(installed.claude.startsWith('Claude\n') && installed.claude.includes('Version 2.1.335, tested'), `Claude shows its tested version: ${JSON.stringify(installed.claude)}`);
  ctx.check(installed.codex.startsWith('Codex\n') && installed.codex.includes('Version 0.173.0, tested'), `Codex shows its tested version: ${JSON.stringify(installed.codex)}`);
  const onOpening = new Set((await ctx.providerSpawns(device)).map(startLine));
  ctx.checkEqual([...onOpening].sort(), ['claude --version', 'codex --version'], 'opening Settings, AI only asked each program its version');

  await ctx.ui.clickText(device, 'Check sign-in', { exact: true });
  await ctx.ui.waitFor(async () => (await rowText(device, 'codex'))?.includes('Signed in with ChatGPT plan'), { label: 'the sign-in check in Settings, AI' });
  const signedIn = { claude: await rowText(device, 'claude'), codex: await rowText(device, 'codex') };
  ctx.check(signedIn.claude.includes('Signed in with Claude subscription'), `Claude shows the Claude subscription: ${JSON.stringify(signedIn.claude)}`);
  ctx.check(!/<email>|<org id>|<organisation>|<user id>/.test(JSON.stringify(signedIn)), 'no email, organisation or user id is shown');
  await ctx.shot(device, 'settings-ai-providers');
  await cancelSettings(device);

  const starts = (await ctx.providerSpawns(device)).map(startLine);
  ctx.checkEqual([...new Set(starts)].sort(), ['claude --version', 'claude auth status --json', 'codex --version', 'codex app-server'], 'every start the app made went to a stand-in');
  ctx.checkEqual(starts.filter((s) => !s.endsWith('--version')).sort(), ['claude auth status --json', 'codex app-server'], 'the sign-in was asked once, on request');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the Claude stand-in saw nothing unexpected');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step(`Settings, AI shows: ${signedIn.claude.split('\n').join(' | ')}; ${signedIn.codex.split('\n').join(' | ')}`);
}

async function refusesDeviceWithoutStandIns(ctx) {
  const refused = (opts) => ctx.launchDevice('ch2', opts).then(() => null, (err) => err.message);
  const bare = await refused(undefined);
  ctx.check(bare?.includes('provider stand-ins'), `a device with no stand-ins env is refused: ${bare}`);
  const handMade = await refused({ env: { CV_PROVIDER_STAND_INS: ctx.run.tmpRoot } });
  ctx.check(handMade?.includes('provider stand-ins'), `a hand-made env is refused: ${handMade}`);
  ctx.checkEqual(ctx.liveDevices().length, 0, 'no device was started');
  ctx.step('devices without the stand-ins env were refused before they started');
}

const PENDING = [
  ['send-and-reply', 'A sent message gets a streamed reply in the chat, the first tab in the middle pane', 'needs a Claude chat that streams a reply'],
  ['tool-call-asks', "A Claude chat's tool call asks the user, and the answer is applied", 'needs every Claude tool call to ask the user'],
  ['saved-across-restart', 'Send, quit and reopen: the chat is there', 'needs chats saved encrypted on the host'],
  ['restart-shows-paused', 'After a restart a chat that was running shows as paused with a note, and nothing resumes until Continue', 'needs restart recovery'],
  ['codex-reply', 'A Codex chat replies', 'needs Codex chats that stream a reply'],
  ['codex-saved-across-restart', 'A Codex chat survives quit and reopen on the same conversation', 'needs Codex chats saved and resumed'],
  ['rewind-branch', 'Rewind on an own message goes back, returns the old text to the box and keeps the rewound part behind a marker', 'needs rewind for Claude chats'],
  ['lock-vault-in-use', 'Locking a vault a chat uses warns, closes its sessions and pauses the chat; reopening it lets the chat carry on', 'needs locking a vault that chats are using'],
];

export default {
  id: 'chats',
  title: 'Native Claude and Codex chats on the provider stand-ins',
  scenarios: [
    {
      id: 'provider-check-on-stand-ins',
      title: 'Settings, AI shows each provider\'s program, version and sign-in method, and every program start reaches a stand-in',
      needsBackend: false,
      run: onProviderStandIns(providerCheckOnStandIns),
    },
    {
      id: 'refuses-device-without-stand-ins',
      title: 'A chat scenario cannot start a device without the provider stand-ins',
      needsBackend: false,
      run: onProviderStandIns(refusesDeviceWithoutStandIns),
    },
    ...PENDING.map(([id, title, pending]) => ({ id, title, pending })),
  ],
};
