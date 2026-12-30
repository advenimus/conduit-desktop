// Run on the target OS after packaging. Only the allowlisted artifacts go to the draft job.
const { strict: assert } = require('node:assert');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { parse, stringify } = require('yaml');
const { bytesOf, platformFiles, readVersion, sha256 } = require('./policy.cjs');

function validateMetadata(info, spec, installers, root) {
  assert.equal(info.version, spec.version, 'Update version differs from tag');
  assert.deepEqual(info.files.map(f => f.url).sort(), [...installers].sort(), 'Unexpected files in updater metadata');
  assert.equal(info.path, info.files[0].url, 'Legacy update path differs from the first installer');
  assert.equal(info.sha512, info.files[0].sha512, 'Legacy update hash differs from the first installer');
  for (const file of info.files) {
    const data = bytesOf(path.join(root, file.url));
    assert.equal(file.size, data.length, 'Incorrect size for ' + file.url);
    assert.equal(file.sha512, createHash('sha512').update(data).digest('base64'), 'Incorrect SHA-512 for ' + file.url);
  }
}

function validateBlockmap(data, file) {
  const map = JSON.parse(gunzipSync(data, { maxOutputLength: 32 * 1024 * 1024 }));
  assert.equal(map.version, '2');
  assert.equal(map.files.length, 1);
  const [{ offset, checksums, sizes }] = map.files;
  assert.equal(offset, 0);
  assert.equal(checksums.length, sizes.length);
  assert(sizes.every(n => Number.isSafeInteger(n) && n > 0));
  assert.equal(sizes.reduce((sum, n) => sum + n, 0), file.size, 'Blockmap does not cover ' + file.url);
}

function stage({ root, out, platform, spec, sha, signature, config }) {
  const { installers, metadata, names } = platformFiles(spec, platform);
  const info = parse(bytesOf(path.join(root, metadata)).toString());
  validateMetadata(info, spec, installers, root);
  if (platform === 'darwin') {
    assert.equal(info.path, installers[0], 'The Mac update must use the arm64 ZIP');
    // electron-builder sets LSMinimumSystemVersion in the app only. electron-updater
    // compares the feed to os.release(), which is the Darwin kernel version.
    assert.equal(config.mac.minimumSystemVersion, '13.5', 'Review the Darwin updater floor when the Mac minimum changes');
    info.minimumSystemVersion = '22.6.0';
  } else {
    assert.equal(info.minimumSystemVersion, undefined, 'An unexpected OS floor would block other platforms');
  }
  if (platform === 'win32') assert(['NotSigned', 'Valid'].includes(signature), 'Windows signature missing or invalid');

  const feed = Buffer.from(stringify(info, { lineWidth: 0 }));
  const hashes = {};
  fs.mkdirSync(out);
  for (const name of names) {
    // The GitHub publisher emits latest*.yml even on a beta. Give prerelease
    // clients their channel-specific file as well as the identical fallback.
    const data = name.endsWith('.yml') ? feed : bytesOf(path.join(root, name));
    if (name.endsWith('.blockmap')) validateBlockmap(data, info.files.find(file => file.url + '.blockmap' === name));
    fs.writeFileSync(path.join(out, name), data, { flag: 'wx' });
    hashes[name] = sha256(data);
  }
  const report = { tag: spec.tag, sha, platform, signature, hashes };
  fs.writeFileSync(path.join(out, 'checks.json'), JSON.stringify(report), { flag: 'wx' });
}

if (require.main === module) {
  stage({
    root: 'release', out: 'verified', platform: process.platform, spec: readVersion(),
    sha: process.env.GITHUB_SHA, signature: process.env.WINDOWS_SIGNATURE,
    config: parse(fs.readFileSync('electron-builder.yml', 'utf8')),
  });
}

module.exports = { stage };
