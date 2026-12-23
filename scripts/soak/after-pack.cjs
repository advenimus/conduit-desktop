// afterPack of the soak test copy: the release hook, then the copy's own Local Network identity, so
// it never shares the released app's (both are keyed on the main executable's LC_UUID).
const path = require('path');
const releaseAfterPack = require('../afterPack.cjs').default;
const identity = require('../mac-local-network-identity.cjs');

const SOAK_BUNDLE_ID = 'com.conduit.soak';

exports.default = async function afterPack(context) {
  await releaseAfterPack(context);
  const name = context.packager.appInfo.productFilename;
  const executable = path.join(context.appOutDir, `${name}.app`, 'Contents', 'MacOS', name);
  identity.writePatchedUuid(executable, identity.deriveUuidBytes(SOAK_BUNDLE_ID));
  console.log(`[soak afterPack] LC_UUID derived from ${SOAK_BUNDLE_ID}`);
};

exports.SOAK_BUNDLE_ID = SOAK_BUNDLE_ID;
