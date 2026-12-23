// The agent helper build (scripts/agent-helper/build.mjs) replaces __CONDUIT_APP_VERSION__ with the
// app's version from the root package.json, since the helper ships inside the app and is released with it.
declare const __CONDUIT_APP_VERSION__: string | undefined;

export const UNBUNDLED_VERSION = '0.0.0-unbundled';

export const SERVER_VERSION: string =
  typeof __CONDUIT_APP_VERSION__ === 'string' ? __CONDUIT_APP_VERSION__ : UNBUNDLED_VERSION;
