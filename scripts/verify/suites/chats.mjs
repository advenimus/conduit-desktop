// Native Claude and Codex chats, run on the provider stand-ins. Every scenario is wrapped in
// onProviderStandIns: a device launched without the stand-ins env fails the scenario before it starts,
// so no scenario ever runs the owner's real Claude Code or Codex or uses their plan. The runnable
// scenarios prove that plumbing; the chat checks are pending until the changes that build chats
// replace them with runs.

import { onProviderStandIns } from '../lib/chat-guard.mjs';

/** The app's own provider check starts `claude` and `codex` from the PATH; both reach the stand-ins and are recorded. */
async function providerCheckOnStandIns(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['ask-allow-deny'], codex: ['stream-reply'] });
  const device = await ctx.launchDevice('ch1', { env: standIns.env });
  await ctx.flows.waitForScreen(device, 'auth');

  const found = await ctx.ui.invoke(device, 'engine_check_availability');
  ctx.checkEqual(found, { 'claude-code': true, codex: true }, 'the app finds Claude and Codex');
  const starts = await ctx.providerSpawns(device);
  ctx.checkEqual(
    [...starts].map((s) => [s.program, s.command, s.args]).sort(),
    [['claude', 'claude', ['--version']], ['codex', 'codex', ['--version']]],
    'each start the app made went to a stand-in and was recorded',
  );
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the Claude stand-in saw nothing unexpected');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step('the app checked for Claude and Codex and reached only the stand-ins');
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
      title: "The app's check for Claude and Codex reaches only the provider stand-ins, and every start is recorded",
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
