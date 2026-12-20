import { useState, useEffect, useCallback } from 'react';
import type { ReleaseNotesManifest, ReleaseEntry } from '../../types/whats-new';
import { errorText } from '../../lib/errorText';
import { invoke } from '../../lib/electron';
import { releasesUpTo } from '../../lib/updateChannel';
import type { ResolvedMode } from '../../lib/appearance/useAppearance';
import held from '../../../release-notes/held.json';
import history from '../../../release-notes/manifest.json';
import { bundledDemo } from './bundledDemos';

const PUBLISHED_BASE = 'https://raw.githubusercontent.com/advenimus/conduit-desktop/main/release-notes';
const LOCAL_BASE = './release-notes';

// Preview dev runs preview unmerged notes; a dev run on production data should show what users see.
export function releaseNotesBase(isDev: boolean, conduitEnv: string | undefined): string {
  return isDev && conduitEnv !== 'production' ? LOCAL_BASE : PUBLISHED_BASE;
}

const MEDIA_BASE = releaseNotesBase(import.meta.env.DEV, import.meta.env.CONDUIT_ENV);
const MANIFEST_URL = `${MEDIA_BASE}/manifest.json`;

// Older clients read the public manifest without filtering out upcoming releases.
function sharedBetaEntry(version: string): ReleaseEntry | undefined {
  return (held as ReleaseNotesManifest).releases.find(
    entry => version.startsWith(`${entry.version}-beta.`) && entry.betaVersions?.includes(version),
  );
}

/** The release's capture in the window's mode; a release recorded only in dark shows the dark one. */
export function getMediaUrl(release: Pick<ReleaseEntry, "version" | "hasLightMedia">, mode: ResolvedMode): string {
  const file = mode === "light" && release.hasLightMedia ? "demo-light.gif" : "demo.gif";
  const source = sharedBetaEntry(release.version)?.version ?? release.version;
  return bundledDemo(source, file) ?? `${MEDIA_BASE}/v${source}/${file}`;
}

interface ReleaseNotesResult {
  releases: ReleaseEntry[];
  loading: boolean;
  error: string | null;
  retry: () => void;
}

// Module-level cache — only fetches once per session
let cachedReleases: ReleaseEntry[] | null = null;
let cachedError: string | null = null;
let fetchPromise: Promise<void> | null = null;

function isValidManifest(data: unknown): data is ReleaseNotesManifest {
  if (!data || typeof data !== 'object') return false;
  const obj = data as Record<string, unknown>;
  if (obj.schema_version !== 1) return false;
  if (!Array.isArray(obj.releases)) return false;
  return obj.releases.every(
    (r: unknown) =>
      r &&
      typeof r === 'object' &&
      typeof (r as Record<string, unknown>).version === 'string' &&
      typeof (r as Record<string, unknown>).title === 'string' &&
      Array.isArray((r as Record<string, unknown>).highlights)
  );
}

// The Vite dev server answers a missing file with index.html and HTTP 200, so a bad body is the only signal.
async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    throw new Error(`Release notes manifest is missing or not valid JSON (${MANIFEST_URL})`);
  }
}

async function fetchManifest(): Promise<void> {
  try {
    const version = await invoke<string>('app_get_version');
    const shared = sharedBetaEntry(version);
    if (shared) {
      // Use the build's history so even an offline first launch opens the correct card.
      const older = releasesUpTo(version, (history as ReleaseNotesManifest).releases).filter(r => r.version !== version);
      cachedReleases = [{ ...shared, version }, ...older.slice(0, 4)];
      cachedError = null;
      return;
    }
    const url = `${MANIFEST_URL}?_t=${Date.now()}`;
    console.log('[whats-new] Fetching manifest:', url);
    const res = await fetch(url, { cache: 'no-store' });
    console.log('[whats-new] Response status:', res.status);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await readJson(res);
    console.log('[whats-new] Parsed data:', JSON.stringify(data).slice(0, 200));
    if (!isValidManifest(data)) {
      console.warn('[whats-new] Invalid manifest format');
      throw new Error('Invalid manifest format');
    }
    cachedReleases = releasesUpTo(version, data.releases).slice(0, 5);
    cachedError = null;
    console.log('[whats-new] Loaded', cachedReleases.length, 'releases');
  } catch (err) {
    cachedReleases = null;
    cachedError = errorText(err, 'Failed to fetch release notes');
    console.error('[whats-new] Fetch error:', cachedError);
  }
}

/** The manifest's releases, or null when it could not load. Shares the session cache with the dialog. */
export async function loadReleaseNotes(): Promise<ReleaseEntry[] | null> {
  if (!cachedReleases && !fetchPromise) fetchPromise = fetchManifest();
  if (fetchPromise) await fetchPromise;
  return cachedReleases;
}

export function useReleaseNotes(): ReleaseNotesResult {
  const [releases, setReleases] = useState<ReleaseEntry[]>(cachedReleases ?? []);
  const [loading, setLoading] = useState(cachedReleases === null && cachedError === null);
  const [error, setError] = useState<string | null>(cachedError);

  const doFetch = useCallback((force?: boolean) => {
    if (cachedReleases && !force) {
      console.log('[whats-new] Using cached releases:', cachedReleases.length);
      setReleases(cachedReleases);
      setLoading(false);
      setError(null);
      return;
    }

    // Reset cache for retry
    if (force) {
      console.log('[whats-new] Force retry — clearing cache');
      cachedReleases = null;
      cachedError = null;
      fetchPromise = null;
    }

    setLoading(true);
    setError(null);

    if (!fetchPromise) {
      fetchPromise = fetchManifest();
    }

    fetchPromise.then(() => {
      console.log('[whats-new] Fetch complete — releases:', cachedReleases?.length ?? 0, 'error:', cachedError);
      setReleases(cachedReleases ?? []);
      setError(cachedError);
      setLoading(false);
    });
  }, []);

  useEffect(() => {
    doFetch();
  }, [doFetch]);

  const retry = useCallback(() => doFetch(true), [doFetch]);

  return { releases, loading, error, retry };
}
