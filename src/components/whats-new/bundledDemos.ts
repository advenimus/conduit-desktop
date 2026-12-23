// Limit Vite to this release's two assets so older demos stay out of the installer.
const demos = import.meta.glob<string>('../../../release-notes/v1.0.0/demo*.gif', {
  query: '?url', import: 'default', eager: true,
});

export function bundledDemo(version: string, file: string): string | undefined {
  return demos[`../../../release-notes/v${version}/${file}`];
}
