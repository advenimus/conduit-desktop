// Shared by packaging and the two GitHub jobs. Write-enabled jobs need no npm install.
const { strict: assert } = require('node:assert');
const { createHash } = require('node:crypto');
const fs = require('node:fs');

const platforms = ['darwin', 'win32', 'linux'];
const tagPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta|rc)\.(0|[1-9]\d*))?$/;

function versionOf(tag) {
  const match = tagPattern.exec(tag);
  assert(match && match[0] === tag, 'Use vX.Y.Z or vX.Y.Z-{alpha,beta,rc}.N');
  const [, major, minor, patch, channel, build] = match;
  const rank = [major, minor, patch, ['alpha', 'beta', 'rc', undefined].indexOf(channel), build ?? 0].map(Number);
  assert(rank.every(Number.isSafeInteger), 'Invalid version number');
  return { tag, version: tag.slice(1), channel, rank };
}

function checkedVersion(tag, pkg, lock) {
  const spec = versionOf(tag);
  for (const value of [pkg.version, lock.version, lock.packages[''].version]) {
    assert.equal(value, spec.version, 'Tag, package and lockfile must agree');
  }
  return spec;
}

function readVersion() {
  const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  return checkedVersion(process.env.GITHUB_REF_NAME, json('package.json'), json('package-lock.json'));
}

function requireNewer(spec, otherTag) {
  const { rank } = versionOf(otherTag);
  const diff = spec.rank.findIndex((part, i) => part !== rank[i]);
  assert(diff >= 0 && spec.rank[diff] > rank[diff], 'Select a version newer than ' + otherTag);
}

function platformFiles({ channel, version }, platform) {
  assert(platforms.includes(platform), 'Unsupported platform');
  const installers = {
    darwin: [`Conduit-${version}-arm64-mac.zip`, `Conduit-${version}-arm64.dmg`],
    win32: [`Conduit-Setup-${version}.exe`],
    linux: [`Conduit-${version}.AppImage`, `conduit_${version}_amd64.deb`],
  }[platform];
  const suffix = { darwin: '-mac.yml', win32: '.yml', linux: '-linux.yml' }[platform];
  const metadata = 'latest' + suffix;
  const names = [...installers];
  if (platform !== 'linux') names.push(...installers.map(name => name + '.blockmap'));
  names.push(metadata);
  if (channel) names.push(channel + suffix);
  return { installers, metadata, names };
}

function allNames(spec) {
  return platforms.flatMap(platform => platformFiles(spec, platform).names).sort();
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function bytesOf(file) {
  const stat = fs.lstatSync(file);
  assert(stat.isFile() && stat.size > 0, 'Expected a nonempty file at ' + file);
  return fs.readFileSync(file);
}

module.exports = { versionOf, checkedVersion, readVersion, requireNewer, platformFiles, allNames, platforms, sha256, bytesOf };
