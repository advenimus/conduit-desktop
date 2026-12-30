// @vitest-environment node
import { gzipSync } from 'node:zlib';
import os from 'node:os';
import { mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';
import { AppUpdater } from 'electron-updater/out/AppUpdater.js';
import { Platform } from 'app-builder-lib';
import { PlatformPackager } from 'app-builder-lib/out/platformPackager.js';
import { Arch } from 'builder-util';
import { createUpdateInfoTasks, writeUpdateInfoFiles } from 'app-builder-lib/out/publish/updateInfoBuilder.js';
import { buildBlockMap } from 'app-builder-lib/out/targets/blockmap/blockmap.js';
import { compareVersions, getEffectiveBetaUpdates } from '../../electron/services/update-channel';
import policy from '../release/policy.cjs';
import preparation from '../release/prepare.cjs';
import workflow from '../release/github.cjs';

const tag = 'v1.0.0-beta.1';
const sha = 'a'.repeat(40);
const spec = policy.versionOf(tag);
const context = { ref: 'refs/tags/' + tag, sha, repo: { owner: 'owner', repo: 'repo' } };
const read = name => readFileSync(name, 'utf8');
const config = parse(read('electron-builder.yml'));
const pipeline = parse(read('.github/workflows/release.yml'));

describe('release workflow', () => {
  it('creates a draft on tag push and reserves publication for an explicit review', () => {
    const { jobs } = pipeline;
    expect(pipeline.permissions).toEqual({ contents: 'read' });
    expect(pipeline.concurrency['cancel-in-progress']).toBe(false);
    expect(jobs.build.if).toContain("github.event_name == 'push'");
    expect(jobs.draft.needs).toContain('build');
    expect(jobs.draft.if).toContain("github.event_name == 'push'");
    expect(jobs.publish.if).toContain("github.event_name == 'workflow_dispatch'");
    expect(jobs.publish.environment).toBe('desktop-release');
    expect(pipeline.on.workflow_dispatch.inputs.accept_unsigned_windows.default).toBe(false);
    for (const job of Object.values(jobs)) {
      const checkout = job.steps.find(step => step.uses?.startsWith('actions/checkout@'));
      expect(checkout.with).toMatchObject({ ref: '${{ github.sha }}', 'persist-credentials': false });
      for (const step of job.steps.filter(s => JSON.stringify(s).includes('secrets.APPLE_'))) {
        expect(step.if).toBe("matrix.platform == 'darwin'");
      }
    }
    expect(read('.github/workflows/release.yml') + read('scripts/release/github.cjs')).not.toMatch(/delete(Artifact|Release|Ref)|createRef|actions: write/);
  });

  it.each(['v1.0.0-test.1','v1.0.0-beta','v1.0.0-betax.1','1.0.0','v1.0.0-rc.02','v01.0.0','v1.0.0\n','v1.0.0+abc'])('rejects %j', value => {
    expect(() => policy.versionOf(value)).toThrow();
  });

  it('requires the package, lockfile and release tag to agree', () => {
    const pkg = JSON.parse(read('package.json'));
    const lock = JSON.parse(read('package-lock.json'));
    expect(policy.checkedVersion('v' + pkg.version, pkg, lock).version).toBe(pkg.version);
    expect(() => policy.checkedVersion('v1.2.3', pkg, lock)).toThrow();
    expect(() => policy.checkedVersion('v' + pkg.version, pkg, { ...lock, version: '1.2.3' })).toThrow();
  });

  it('uses UTF-8 for every Windows environment file', () => {
    const writers = pipeline.jobs.build.steps.filter(step => step.run?.includes('$env:GITHUB_ENV'));
    expect(writers.length).toBeGreaterThan(0);
    for (const step of writers) expect(step.shell).toBe('pwsh');
  });

  it('includes the beta guide, upgrade limits and both demo themes', () => {
    const body = workflow.notes(spec, sha, 'NotSigned');
    expect(body).toContain(spec.tag);
    expect(body).toContain('Settings > General > Updates');
    expect(body).toContain('demo-light.gif');
    expect(body).toContain('demo.gif');
    expect(body).toContain('unsigned');
  });

  it('pins lightweight and annotated tags to the reviewed main history', async () => {
    const git = { getRef: vi.fn(async () => ({ data: { object: { type: 'commit', sha } } })), getTag: vi.fn() };
    const repos = { compareCommitsWithBasehead: vi.fn(async () => ({ data: { status: 'ahead' } })) };
    const api = { rest: { git, repos } };
    await workflow.checkSource(api, context, spec);
    git.getRef.mockResolvedValue({ data: { object: { type: 'tag', sha: 'b'.repeat(40) } } });
    git.getTag.mockResolvedValue({ data: { object: { type: 'commit', sha } } });
    await workflow.checkSource(api, context, spec);
    await expect(workflow.checkSource(api, { ...context, sha: 'f'.repeat(40) }, spec)).rejects.toThrow();
    await expect(workflow.checkSource(api, { ...context, ref: 'refs/heads/main' }, spec)).rejects.toThrow();
    repos.compareCommitsWithBasehead.mockResolvedValue({ data: { status: 'diverged' } });
    await expect(workflow.checkSource(api, context, spec)).rejects.toThrow();
  });
});

function fixture(platform, change = () => {}) {
  const root = mkdtempSync(path.join(process.cwd(), '.release-fixture-'));
  const out = path.join(root, 'verified');
  try {
    const { installers, metadata, names } = policy.platformFiles(spec, platform);
    const files = installers.map(url => {
      const data = Buffer.from('installer ' + url);
      writeFileSync(path.join(root, url), data);
      return { url, size: data.length, sha512: createHash('sha512').update(data).digest('base64') };
    });
    for (const file of names.filter(n => n.endsWith('.blockmap'))) {
      const item = files.find(f => f.url + '.blockmap' === file);
      const blocks = { version: '2', files: [{ offset: 0, checksums: ['hash'], sizes: [item.size] }] };
      writeFileSync(path.join(root, file), gzipSync(JSON.stringify(blocks)));
    }
    const info = { version: spec.version, files, path: files[0].url, sha512: files[0].sha512 };
    writeFileSync(path.join(root, metadata), stringify(info));
    change({ root, info, metadata });
    preparation.stage({ root, out, platform, spec, sha, signature: 'NotSigned', config });
    return names.filter(n => n.endsWith('.yml')).map(n => parse(read(path.join(out, n))));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('installer and updater staging', () => {
  it.each(['darwin','linux','win32'])('checks %s metadata and emits identical beta and fallback feeds', platform => {
    const [latest, beta] = fixture(platform);
    expect(latest).toEqual(beta);
    expect(latest.version).toBe(spec.version);
    expect(latest.minimumSystemVersion).toBe(platform === 'darwin' ? '22.6.0' : undefined);
  });

  it('keeps pre-13.5 Macs off the beta while allowing supported upgrades and beta to stable', () => {
    const [feed] = fixture('darwin');
    expect(config.mac.minimumSystemVersion).toBe('13.5');
    expect(compareVersions('22.5.0', feed.minimumSystemVersion)).toBe(-1);
    expect(compareVersions('22.6.0', feed.minimumSystemVersion)).toBe(0);
    expect(compareVersions('23.0.0', feed.minimumSystemVersion)).toBe(1);
    expect(compareVersions('0.18.4-beta.2', feed.version)).toBe(-1);
    expect(compareVersions(feed.version, '1.0.0')).toBe(-1);
    expect(getEffectiveBetaUpdates(false, feed.version)).toBe(false);
    const stable = policy.platformFiles(policy.versionOf('v1.0.0'), 'darwin');
    expect(stable.names.filter(name => name.endsWith('.yml'))).toEqual(['latest-mac.yml']);
  });

  it('rejects broken differential download data', () => {
    expect(() => fixture('win32', ({ root, info }) => writeFileSync(path.join(root, info.path + '.blockmap'), 'broken'))).toThrow();
  });

  it.each(['metadata','installer','blockmap','empty'])('rejects a missing or empty %s', kind => {
    expect(() => fixture('darwin', ({ root, info, metadata }) => {
      const file = path.join(root, kind === 'metadata' ? metadata : info.path + (kind === 'blockmap' ? '.blockmap' : ''));
      if (kind === 'empty') writeFileSync(file, '');
      else rmSync(file);
    })).toThrow();
  });

  it.each(['url','size','sha512','version','path','missing','extra'])('rejects mismatched updater %s', field => {
    expect(() => fixture('linux', ({ root, info, metadata }) => {
      if (field === 'missing') info.files.pop();
      else if (field === 'extra') info.files.push(info.files[0]);
      else if (field in info) info[field] = 'wrong';
      else info.files[1][field] = 'wrong';
      writeFileSync(path.join(root, metadata), stringify(info));
    })).toThrow();
  });
});

function candidate(signature = 'NotSigned', version = spec) {
  const source = { ...context, ref: 'refs/tags/' + version.tag };
  const release = { id: 42, draft: true, tag_name: version.tag, prerelease: !!version.channel, target_commitish: sha,
    body: workflow.notes(version, sha, signature), name: 'Conduit ' + version.tag };
  const assets = policy.allNames(version).map((name, i) => ({ id: i + 1, name, size: i + 1, state: 'uploaded', digest: 'sha256:' + 'd'.repeat(64) }));
  const approve = { releaseId: '42', sha, digest: workflow.review(version, source, release, assets), acceptUnsigned: 'true' };
  const repos = {
    getRelease: async () => ({ data: release }),
    compareCommitsWithBasehead: async () => ({ data: { status: 'identical' } }),
    updateRelease: vi.fn(), listReleases: vi.fn(), listReleaseAssets: vi.fn(),
  };
  const git = { getRef: async () => ({ data: { object: { type: 'commit', sha } } }) };
  const api = { rest: { repos, git }, paginate: async fn => fn === repos.listReleases ? [release] : assets };
  const publish = () => workflow.promote(api, source, version, approve);
  return { release, assets, approve, repos, api, publish };
}

describe('immutable draft promotion', () => {
  it('publishes a reviewed beta without changing stable latest', async () => {
    const { publish, repos } = candidate();
    await publish();
    expect(repos.updateRelease).toHaveBeenCalledWith(expect.objectContaining({ release_id: 42, draft: false, make_latest: 'false' }));
  });

  it('allows promotion of a newer signed stable version with no exception', async () => {
    const { approve, publish, repos } = candidate('Valid', policy.versionOf('v1.0.0'));
    approve.acceptUnsigned = 'false';
    await publish();
    expect(repos.updateRelease).toHaveBeenCalledWith(expect.objectContaining({ make_latest: 'true' }));
  });

  it.each([
    ['unsigned without consent', c => { c.approve.acceptUnsigned = 'false'; }],
    ['wrong id', c => { c.approve.releaseId = '43'; }],
    ['wrong commit', c => { c.approve.sha = 'b'.repeat(40); }],
    ['wrong digest', c => { c.approve.digest = 'e'.repeat(64); }],
    ['changed digest', c => { c.assets[0].digest = 'sha256:' + 'e'.repeat(64); }],
    ['missing digest', c => { delete c.assets[0].digest; }],
    ['replaced asset', c => { c.assets[0].id += 100; }],
    ['missing beta metadata', c => { c.assets.splice(c.assets.findIndex(a => a.name === 'beta.yml'), 1); }],
    ['missing fallback metadata', c => { c.assets.splice(c.assets.findIndex(a => a.name === 'latest.yml'), 1); }],
    ['extra asset', c => { c.assets.push({ ...c.assets[0], name: 'debug.log' }); }],
    ['zero bytes', c => { c.assets[0].size = 0; }],
    ['incomplete asset', c => { c.assets[0].state = 'starter'; }],
    ['edited notes', c => { c.release.body += ' edited'; }],
    ['wrong channel', c => { c.release.prerelease = false; }],
    ['wrong tag', c => { c.release.tag_name = 'v1.0.0-beta.2'; }],
    ['already published', c => { c.release.draft = false; }],
    ['later release', c => { c.api.paginate = async () => [{ draft: false, tag_name: 'v1.0.0' }]; }],
  ])('fails closed on %s', async (_name, change) => {
    const c = candidate();
    change(c);
    await expect(c.publish()).rejects.toThrow();
    expect(c.repos.updateRelease).not.toHaveBeenCalled();
  });
});

// Use the locked builder's actual artifact expansion, blockmaps and update writer.
// No signing, packaging, credentials or network calls are needed.
async function buildFixture(dir, platform) {
  const arch = platform === 'darwin' ? Arch.arm64 : Arch.x64;
  const osPlatform = { darwin: Platform.MAC, linux: Platform.LINUX, win32: Platform.WINDOWS }[platform];
  const packager = Object.create(PlatformPackager.prototype);
  Object.defineProperties(packager, {
    platform: { value: osPlatform },
    platformSpecificBuildOptions: { value: config[osPlatform.buildConfigurationKey] },
    config: { value: config },
    appInfo: { value: { name: 'conduit', sanitizedProductName: config.productName, version: spec.version } },
    getResource: { value: async () => null },
  });
  const root = path.join(dir, platform);
  mkdirSync(root);
  const formats = { darwin: ['zip', 'dmg'], linux: ['AppImage', 'deb'], win32: ['exe'] };
  const tasks = [];
  for (const ext of formats[platform]) {
    const options = config[ext === 'AppImage' ? 'appImage' : ext] ?? {};
    const name = packager.expandArtifactNamePattern(options, ext, arch);
    const file = path.join(root, name);
    const data = Buffer.from(name.repeat(256));
    writeFileSync(file, data);
    const updateInfo = platform === 'linux'
      ? { size: data.length, sha512: createHash('sha512').update(data).digest('base64') }
      : await buildBlockMap(file, 'gzip', file + '.blockmap');
    tasks.push(...await createUpdateInfoTasks({ packager, file, arch, updateInfo, target: { outDir: root } }, [config.publish]));
  }
  await writeUpdateInfoFiles(tasks, { emitArtifactCreated: async () => {} });
  const out = path.join(dir, 'desktop-' + platform);
  preparation.stage({ root, out, platform, spec, sha, signature: 'NotSigned', config });
  return out;
}

it('checks the full set from the locked electron-builder and catches modifications in transit', async () => {
  const root = mkdtempSync(path.join(process.cwd(), '.release-fixture-'));
  try {
    for (const platform of policy.platforms) await buildFixture(root, platform);
    const checked = workflow.collect(spec, sha, root);
    expect(Object.keys(checked.hashes).sort()).toEqual(policy.allNames(spec));
    expect(checked.signature).toBe('NotSigned');
    expect(() => workflow.collect(spec, 'f'.repeat(40), root)).toThrow();
    writeFileSync(checked.paths['latest.yml'], 'bad feed');
    expect(() => workflow.collect(spec, sha, root)).toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('makes the installed updater reject an older Darwin and admit 13.5 on both feeds', () => {
  const release = vi.spyOn(os, 'release');
  const updater = { _logger: { info: vi.fn(), warn: vi.fn() } };
  try {
    for (const feed of fixture('darwin')) {
      release.mockReturnValue('22.5.0');
      expect(AppUpdater.prototype.checkIfUpdateSupported.call(updater, feed)).toBe(false);
      release.mockReturnValue('22.6.0');
      expect(AppUpdater.prototype.checkIfUpdateSupported.call(updater, feed)).toBe(true);
    }
  } finally {
    release.mockRestore();
  }
});
