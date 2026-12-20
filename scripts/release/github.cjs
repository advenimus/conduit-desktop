// This module runs in actions/github-script. It uses only built-ins and the checked-out policy.
const { strict: assert } = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const { allNames, bytesOf, platformFiles, platforms, readVersion, requireNewer, sha256 } = require('./policy.cjs');

async function checkSource(github, { repo, ref, sha }, spec) {
  assert.equal(ref, 'refs/tags/' + spec.tag, 'Run from the exact release tag');
  assert.match(sha, /^[a-f0-9]{40}$/);
  const { git, repos } = github.rest;
  const { data } = await git.getRef({ ...repo, ref: 'tags/' + spec.tag });
  const object = data.object.type === 'tag'
    ? (await git.getTag({ ...repo, tag_sha: data.object.sha })).data.object
    : data.object;
  assert.equal(object.type, 'commit');
  assert.equal(object.sha, sha, 'The tag moved since checkout');
  const compare = await repos.compareCommitsWithBasehead({ ...repo, basehead: sha + '...main', per_page: 1 });
  assert(['ahead', 'identical'].includes(compare.data.status), 'The release commit must already be on main');
}

async function checkReleases(github, repo, spec, allowedId) {
  const releases = await github.paginate(github.rest.repos.listReleases, { ...repo, per_page: 100 });
  for (const release of releases) {
    if (release.tag_name === spec.tag) {
      assert(release.draft && release.id === allowedId, 'Release already exists. Never reuse a version.');
    } else if (!release.draft && /^v\d+\.\d+\.\d+/.test(release.tag_name)) {
      requireNewer(spec, release.tag_name);
    }
  }
}

function notes(spec, sha, signature) {
  assert(['Valid', 'NotSigned'].includes(signature), 'Missing Windows signature status');
  const text = fs.readFileSync(`docs/releases/${spec.tag}.md`, 'utf8').trim();
  assert(text, 'Missing release notes');
  return [
    text, '', '### Downloads', '',
    '| Platform | File |', '| --- | --- |',
    '| macOS 13.5 or later, Apple Silicon | `.dmg` |',
    '| Windows x64 | `.exe` |',
    '| Linux x64 | `.AppImage` or `.deb` |',
    '', signature === 'Valid' ? 'The Windows installer is signed.' : '**The Windows installer is unsigned.**',
    '', 'Built from `' + sha + '`.',
  ].join('\n');
}

function review(spec, { sha }, release, assets, expected = null) {
  assert.equal(release.draft, true, 'Can only promote a draft');
  assert.equal(release.tag_name, spec.tag);
  assert.equal(release.target_commitish, sha);
  assert.equal(release.prerelease, !!spec.channel);
  assert.equal(release.name, 'Conduit ' + spec.tag);
  const body = release.body.replace(/\r\n/g, '\n');
  assert(['Valid', 'NotSigned'].some(state => body === notes(spec, sha, state)), 'Unexpected draft notes');
  const sorted = [...assets].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  assert.deepEqual(sorted.map(a => a.name), allNames(spec), 'Incomplete or unexpected release files');
  const files = sorted.map(({ id, state, name, size, digest }) => {
    assert.equal(state, 'uploaded');
    assert(Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(size) && size > 0);
    assert.match(digest, /^sha256:[0-9a-f]{64}$/, 'GitHub must return a SHA-256 for ' + name);
    if (expected) assert.equal(digest, 'sha256:' + expected[name], 'Upload changed ' + name);
    return { id, name, size, digest };
  });
  return sha256(JSON.stringify({ releaseId: release.id, tag: spec.tag, sha, body, files }));
}

function collect(spec, sha, dir) {
  const hashes = {};
  const paths = {};
  let signature;
  for (const platform of platforms) {
    const folder = path.join(dir, 'desktop-' + platform);
    const { names } = platformFiles(spec, platform);
    assert.deepEqual(fs.readdirSync(folder).sort(), [...names, 'checks.json'].sort());
    const report = JSON.parse(bytesOf(path.join(folder, 'checks.json')).toString());
    assert.equal(report.platform, platform);
    assert.equal(report.sha, sha);
    assert.equal(report.tag, spec.tag);
    if (platform === 'win32') signature = report.signature;
    for (const name of names) {
      paths[name] = path.join(folder, name);
      hashes[name] = sha256(bytesOf(paths[name]));
      assert.equal(hashes[name], report.hashes[name], 'Artifact changed in transit: ' + name);
    }
  }
  return { hashes, paths, signature };
}

async function inspect(github, context, spec, id, hashes) {
  const args = { ...context.repo, release_id: id };
  const { repos } = github.rest;
  const { data: release } = await repos.getRelease(args);
  assert.equal(release.id, id);
  const assets = await github.paginate(repos.listReleaseAssets, { ...args, per_page: 100 });
  const digest = review(spec, context, release, assets, hashes);
  return { release, digest, assets };
}

async function draft(github, context, core) {
  assert.equal(context.eventName, 'push');
  const spec = readVersion();
  const { repo, sha } = context;
  const { hashes, paths, signature } = collect(spec, sha, 'release-input');
  await checkReleases(github, repo, spec);
  await checkSource(github, context, spec);
  const { repos } = github.rest;
  const { data: release } = await repos.createRelease({
    ...repo, tag_name: spec.tag, target_commitish: sha, name: 'Conduit ' + spec.tag,
    body: notes(spec, sha, signature), prerelease: !!spec.channel, draft: true,
  });
  assert.equal(release.draft, true);
  for (const name of allNames(spec)) {
    const data = bytesOf(paths[name]);
    await repos.uploadReleaseAsset({
      ...repo, release_id: release.id, name, data,
      headers: { 'content-type': 'application/octet-stream', 'content-length': data.length },
    });
  }
  const { digest, assets } = await inspect(github, context, spec, release.id, hashes);
  await core.summary.addHeading('Review draft ' + spec.tag)
    .addCodeBlock(`release_id=${release.id}\nreviewed_sha=${sha}\nreviewed_digest=${digest}\nWindows Authenticode=${signature}`)
    .addTable([['Asset', 'Bytes', 'SHA-256'], ...assets.map(a => [a.name, String(a.size), a.digest.slice(7)])])
    .write();
}

async function promote(github, context, spec, { releaseId, sha, digest, acceptUnsigned }) {
  assert.equal(sha, context.sha, 'Choose the exact reviewed commit');
  assert.match(releaseId, /^[1-9]\d*$/);
  const id = Number(releaseId);
  assert(Number.isSafeInteger(id));
  await checkReleases(github, context.repo, spec, id);
  const checked = await inspect(github, context, spec, id);
  assert.equal(checked.digest, digest, 'The draft differs from the approved build');
  if (checked.release.body.replace(/\r\n/g, '\n') === notes(spec, sha, 'NotSigned')) {
    assert.equal(acceptUnsigned, 'true', 'Explicit approval required for unsigned Windows installers');
  }
  await checkSource(github, context, spec);
  await github.rest.repos.updateRelease({
    ...context.repo, release_id: id, draft: false, make_latest: spec.channel ? 'false' : 'true',
  });
}

async function publish(github, context) {
  assert.equal(context.eventName, 'workflow_dispatch');
  const inputs = context.payload.inputs;
  await promote(github, context, readVersion(), {
    releaseId: inputs.release_id, sha: inputs.reviewed_sha, digest: inputs.reviewed_digest,
    acceptUnsigned: inputs.accept_unsigned_windows,
  });
}

module.exports = { checkSource, checkReleases, collect, draft, notes, promote, publish, review, readVersion };
