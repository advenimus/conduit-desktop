// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { designSystemAlias } from '../design-system-alias';

const ROOT = path.resolve(__dirname, '..', '..');
const DESIGN = path.join(ROOT, 'design-system');
const NAME = '@conduit/design-system';
const readJson = <T>(...segments: string[]): T => JSON.parse(fs.readFileSync(path.join(ROOT, ...segments), 'utf8')) as T;

const app = readJson<{ dependencies: Record<string, string>; devDependencies: Record<string, string> }>('package.json');
const design = readJson<{ name: string; exports: Record<string, string>; peerDependencies: Record<string, string>; devDependencies: Record<string, string> }>('design-system', 'package.json');

// A product that installs the parts does not need what shows, tests and checks them.
const OWN_TOOLS = new Set(['__tests__', 'catalogue', 'scripts', 'test']);
const OWN_TOOL_FILE = /\.(test|show)\.tsx?$|^(vite|vitest)\.config\.ts$/;

/** Every TypeScript file of the folder, each with whether it is only for showing and testing the parts. */
function sourceFiles(dir: string, tools = false): { file: string; tools: boolean }[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === 'dist' ? [] : sourceFiles(full, tools || OWN_TOOLS.has(entry.name));
    return /\.tsx?$/.test(entry.name) ? [{ file: full, tools: tools || OWN_TOOL_FILE.test(entry.name) }] : [];
  });
}

const FILES = sourceFiles(DESIGN);

const packageOf = (specifier: string) => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

function importedPackages(files: readonly { file: string }[]): Set<string> {
  return new Set(
    files
      .flatMap(({ file }) => ts.preProcessFile(fs.readFileSync(file, 'utf8')).importedFiles.map((i) => i.fileName))
      .filter((specifier) => !specifier.startsWith('.') && !specifier.startsWith('node:'))
      .map(packageOf),
  );
}

describe('the design system package', () => {
  it('asks for the versions the app uses', () => {
    const installed = { ...app.dependencies, ...app.devDependencies };
    for (const [name, range] of Object.entries({ ...design.peerDependencies, ...design.devDependencies })) expect(range, name).toBe(installed[name]);
  });

  it('names every package its parts import', () => {
    const imported = importedPackages(FILES.filter((source) => !source.tools));
    expect([...imported, 'tailwindcss'].sort()).toEqual(Object.keys(design.peerDependencies).sort());
  });

  it('names every package its own tests and catalogue import, so the folder can test itself anywhere', () => {
    const named = new Set([...Object.keys(design.peerDependencies), ...Object.keys(design.devDependencies)]);
    expect([...importedPackages(FILES)].filter((name) => !named.has(name))).toEqual([]);
  });

  it('is found at the same files by its own exports, by Vite and by TypeScript', () => {
    const { config } = ts.readConfigFile(path.join(ROOT, 'tsconfig.json'), ts.sys.readFile) as { config: { compilerOptions: { paths: Record<string, string[]> } } };
    for (const entry of ['.', './icons']) {
      const specifier = path.posix.join(NAME, entry);
      const file = path.join(DESIGN, design.exports[entry]);
      expect(fs.existsSync(file), file).toBe(true);
      expect(designSystemAlias.filter((a) => a.find.test(specifier)).map((a) => a.replacement), specifier).toEqual([file]);
      expect(config.compilerOptions.paths[specifier].map((p) => path.join(ROOT, p)), specifier).toEqual([file]);
    }
    expect(design.name).toBe(NAME);
  });
});
