// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type DockerModule = { dockerContextArgs(): Promise<string[]>; docker(args: string[], opts?: object): Promise<{ stdout: string }> };

const originalPath = process.env.PATH;
const dirs: string[] = [];

// A fake `docker` on the PATH: `context ls` lists `contexts`, any other call prints its own arguments.
async function withFakeDocker(contexts: string[]): Promise<DockerModule> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-docker-'));
  dirs.push(dir);
  const script = `#!/bin/sh\nif [ "$1" = "context" ] && [ "$2" = "ls" ]; then printf '%s\\n' ${contexts.map((c) => `'${c}'`).join(' ')}; else echo "$@"; fi\n`;
  fs.writeFileSync(path.join(dir, 'docker'), script, { mode: 0o755 });
  process.env.PATH = `${dir}:${originalPath}`;
  vi.resetModules();
  return (await import('../verify/lib/docker.mjs' as string)) as DockerModule;
}

afterEach(() => {
  process.env.PATH = originalPath;
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('verify docker context', () => {
  it('names the orbstack context on every call when this machine has it', async () => {
    const mod = await withFakeDocker(['default', 'desktop-linux', 'orbstack']);
    expect(await mod.dockerContextArgs()).toEqual(['--context', 'orbstack']);
    expect((await mod.docker(['compose', 'up', '-d'])).stdout.trim()).toBe('--context orbstack compose up -d');
  });

  it('uses the default context on a machine without orbstack', async () => {
    const mod = await withFakeDocker(['default']);
    expect(await mod.dockerContextArgs()).toEqual([]);
    expect((await mod.docker(['info'])).stdout.trim()).toBe('info');
  });
});
