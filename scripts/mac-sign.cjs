// electron-builder's mac.sign hook. Signs the app as electron-builder would, except the agent helper
// (Conduit's MCP server program), which gets its own identifier and its own entitlements instead of
// the app's, so it never shares the app's code identity. Then checks the helper's signature.
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const HELPER_IDENTIFIER = 'com.conduit.agent-helper';
const HELPER_ENTITLEMENTS = path.resolve(__dirname, '..', 'build', 'entitlements.agent-helper.plist');
const HELPER_IN_APP = path.join('Contents', 'Resources', 'agent-helper', 'conduit-mcp');

function isAgentHelper(appPath, file) {
  return file === path.join(appPath, HELPER_IN_APP);
}

function helperSignOptions(base) {
  return {
    ...base,
    entitlements: HELPER_ENTITLEMENTS,
    hardenedRuntime: true,
    additionalArguments: [...(base.additionalArguments ?? []), '--identifier', HELPER_IDENTIFIER],
  };
}

function entitlementKeys(xml) {
  return [...xml.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]).sort();
}

/** Throws unless `file` is validly signed as the agent helper: its identifier, hardened runtime, its entitlements only. */
function checkHelperSignature(file) {
  execFileSync('codesign', ['--verify', '--strict', file], { stdio: 'pipe' });
  // codesign writes the description to stderr.
  const described = spawnSync('codesign', ['-dv', file], { encoding: 'utf-8' }).stderr;
  if (!described.includes(`Identifier=${HELPER_IDENTIFIER}\n`)) throw new Error(`[mac-sign] ${file} is not signed as ${HELPER_IDENTIFIER}`);
  if (!/flags=0x[0-9a-f]+\([^)]*runtime[^)]*\)/.test(described)) throw new Error(`[mac-sign] ${file} is not signed with the hardened runtime`);
  const signed = entitlementKeys(spawnSync('codesign', ['-d', '--entitlements', '-', '--xml', file], { encoding: 'utf-8' }).stdout);
  const wanted = entitlementKeys(fs.readFileSync(HELPER_ENTITLEMENTS, 'utf-8'));
  if (signed.join(',') !== wanted.join(',')) {
    throw new Error(`[mac-sign] ${file} has entitlements [${signed.join(', ')}], expected [${wanted.join(', ')}]`);
  }
}

async function sign(opts) {
  const { signAsync } = await import('@electron/osx-sign');
  const base = opts.optionsForFile;
  await signAsync({
    ...opts,
    optionsForFile: (file) => (isAgentHelper(opts.app, file) ? helperSignOptions(base(file)) : base(file)),
  });
  checkHelperSignature(path.join(opts.app, HELPER_IN_APP));
  console.log(`[mac-sign] agent helper signed as ${HELPER_IDENTIFIER} with its own entitlements`);
}

module.exports = {
  sign,
  default: sign,
  HELPER_IDENTIFIER,
  HELPER_ENTITLEMENTS,
  HELPER_IN_APP,
  isAgentHelper,
  helperSignOptions,
  checkHelperSignature,
};
