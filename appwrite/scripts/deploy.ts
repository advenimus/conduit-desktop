import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { AppwriteException, Client, Compression, Functions, Runtime, Storage, TablesDB } from 'node-appwrite';
import { InputFile } from 'node-appwrite/file';
import { handle } from '../src/api/handler.ts';
import { AppwriteStore } from '../src/api/store.ts';
import { SEED_CONFIG, SEED_TIERS, withSeedFeatures } from '../src/schema/seed.ts';
import { BUCKETS, DATABASE_ID, GUARDS_TABLE, TABLES } from '../src/schema/tables.ts';
import type { ColumnSpec, TableSpec } from '../src/schema/types.ts';
import { checkPush, checkTarget, prepareRelease } from './lib/release.ts';
import { buildFunctionTarball } from './lib/build.ts';

// On loopback, applies the schema, buckets and active API. Hosted preparation is a separate path that
// leaves the previous deployment active. Env: APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY.
// Function variables come from CONDUIT_SERVICE_SECRET, CONDUIT_API_ENDPOINT, RESEND_*, CONDUIT_LOOKUP_SIGNING_KEY, CONDUIT_RELAY_SIGNING_KEY and CONDUIT_APNS_* when set.

const { values: flags } = parseArgs({
  options: {
    'check-push': { type: 'string' },
    'prepare-release': { type: 'string' },
    'expected-project': { type: 'string' },
    'expected-active': { type: 'string' },
    sha256: { type: 'string' },
    seed: { type: 'boolean', default: false },
    'skip-function': { type: 'boolean', default: false },
    'function-only': { type: 'boolean', default: false },
  },
});

const env = process.env;
if (flags['check-push'] !== undefined) {
  if (Object.entries(flags).some(([key, value]) => key !== 'check-push' && value !== false && value !== undefined)) {
    throw new Error('Use --check-push alone. It never deploys.');
  }
  checkPush(env, flags['check-push']);
  console.log('Offline APNs validation passed. Verify delivery on a physical device before release.');
  process.exit(0);
}
const preparing = flags['prepare-release'] !== undefined;
if (preparing && (flags.seed || flags['function-only'] || flags['skip-function'])) {
  throw new Error('Release preparation cannot be combined with local deployment options.');
}
if (!preparing && [flags.sha256, flags['expected-project'], flags['expected-active']].some(v => v !== undefined)) {
  throw new Error('Deployment pins require --prepare-release.');
}
checkTarget(env.APPWRITE_ENDPOINT ?? '', env.APPWRITE_PROJECT_ID ?? '', preparing);
for (const k of ['APPWRITE_ENDPOINT', 'APPWRITE_PROJECT_ID', 'APPWRITE_API_KEY']) {
  if (!env[k]) throw new Error(`${k} is required`);
}
const client = new Client().setEndpoint(env.APPWRITE_ENDPOINT!).setProject(env.APPWRITE_PROJECT_ID!).setKey(env.APPWRITE_API_KEY!);
const db = new TablesDB(client);
const log = (msg: string) => console.log(`[deploy] ${msg}`);
const missing = (e: unknown) => e instanceof AppwriteException && e.code === 404;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const FUNCTION_ID = 'api';

async function ensureDatabase(): Promise<void> {
  try {
    await db.get({ databaseId: DATABASE_ID });
  } catch (e) {
    if (!missing(e)) throw e;
    await db.create({ databaseId: DATABASE_ID, name: 'Conduit' });
    log(`created database ${DATABASE_ID}`);
  }
}

async function createColumn(table: string, key: string, col: ColumnSpec): Promise<void> {
  const base = { databaseId: DATABASE_ID, tableId: table, key, required: false };
  switch (col.type) {
    case 'uuid':
      return void (await db.createVarcharColumn({ ...base, size: 36 }));
    case 'varchar':
      return void (await db.createVarcharColumn({ ...base, size: col.size ?? 255 }));
    case 'text':
      return void (await db.createTextColumn(base));
    case 'longtext':
    case 'json':
      return void (await db.createLongtextColumn(base));
    case 'int':
      return void (await db.createIntegerColumn(base));
    case 'bigint':
      return void (await db.createBigIntColumn(base));
    case 'float':
      return void (await db.createFloatColumn(base));
    case 'bool':
      return void (await db.createBooleanColumn(base));
    case 'datetime':
      return void (await db.createDatetimeColumn(base));
    case 'text[]':
      return void (await db.createVarcharColumn({ ...base, size: 1024, array: true }));
  }
}

async function waitAvailable(table: string): Promise<void> {
  for (let i = 0; i < 240; i++) {
    const t = await db.getTable({ databaseId: DATABASE_ID, tableId: table });
    const states = [...t.columns.map((c) => (c as { status: string }).status), ...t.indexes.map((x) => x.status)];
    if (states.some((s) => s === 'failed')) throw new Error(`a column or index of ${table} failed: ${JSON.stringify(t.columns.concat(t.indexes as never[]).filter((c) => (c as { status: string }).status === 'failed'))}`);
    if (states.every((s) => s === 'available')) return;
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${table}`);
}

async function ensureTable(spec: Pick<TableSpec, 'name' | 'columns' | 'primaryKey' | 'unique' | 'indexes' | 'realtime'>): Promise<void> {
  let existing;
  try {
    existing = await db.getTable({ databaseId: DATABASE_ID, tableId: spec.name });
  } catch (e) {
    if (!missing(e)) throw e;
    await db.createTable({ databaseId: DATABASE_ID, tableId: spec.name, name: spec.name, rowSecurity: Boolean(spec.realtime), permissions: [] });
    log(`created table ${spec.name}`);
    existing = await db.getTable({ databaseId: DATABASE_ID, tableId: spec.name });
  }
  const have = new Set(existing.columns.map((c) => (c as { key: string }).key));
  const keyCol = spec.primaryKey.length === 1 ? spec.primaryKey[0] : null;
  for (const [name, col] of Object.entries(spec.columns)) {
    if (name === keyCol || have.has(name)) continue;
    await createColumn(spec.name, name, col);
    log(`  + ${spec.name}.${name} (${col.type})`);
  }
  await waitAvailable(spec.name);

  const haveIdx = new Set(existing.indexes.map((x) => x.key));
  const attr = (c: string) => (c === keyCol ? '$id' : c);
  const wanted: { key: string; type: 'key' | 'unique'; columns: string[] }[] = [];
  for (const cols of spec.indexes ?? []) wanted.push({ key: `ix_${cols.join('_')}`.slice(0, 36), type: 'key', columns: cols.map(attr) });
  for (const cols of spec.unique ?? []) {
    // Nullable unique columns allow many NULLs in Postgres; those stay a plain index and the api enforces them.
    const allRequired = cols.every((c) => !spec.columns[c]!.nullable);
    wanted.push({ key: `${allRequired ? 'uq' : 'ix'}_${cols.join('_')}`.slice(0, 36), type: allRequired ? 'unique' : 'key', columns: cols.map(attr) });
  }
  if (spec.primaryKey.length > 1) wanted.push({ key: `pk_${spec.primaryKey.join('_')}`.slice(0, 36), type: 'unique', columns: [...spec.primaryKey] });
  // MariaDB refuses a second index over the same columns; keep the unique one.
  const sameCols = (a: { columns: string[] }, b: { columns: string[] }) => a.columns.join() === b.columns.join();
  const distinct = wanted.filter((idx, i) => !wanted.some((o, j) => j !== i && sameCols(idx, o) && (o.type === 'unique' && idx.type === 'key' || (o.type === idx.type && j < i))));
  for (const idx of distinct) {
    if (haveIdx.has(idx.key) || idx.columns.every((c) => c === '$id')) continue;
    await db.createIndex({ databaseId: DATABASE_ID, tableId: spec.name, key: idx.key, type: idx.type as never, columns: idx.columns });
    log(`  + index ${spec.name}.${idx.key}`);
  }
  await waitAvailable(spec.name);
}

async function ensureBuckets(): Promise<void> {
  const storage = new Storage(client);
  for (const b of BUCKETS) {
    try {
      const have = await storage.getBucket({ bucketId: b.id });
      const want = 'permissions' in b ? [...b.permissions] : [];
      if (JSON.stringify(have.$permissions) !== JSON.stringify(want)) {
        await storage.updateBucket({ bucketId: b.id, name: b.name, permissions: want, fileSecurity: true, enabled: true, maximumFileSize: b.maxBytes });
        log(`updated bucket ${b.id} permissions`);
      }
    } catch (e) {
      if (!missing(e)) throw e;
      await storage.createBucket({
        bucketId: b.id, name: b.name, permissions: 'permissions' in b ? [...b.permissions] : [], fileSecurity: true, enabled: true, maximumFileSize: b.maxBytes,
        compression: Compression.None, encryption: true, antivirus: false,
      });
      log(`created bucket ${b.id}`);
    }
  }
}

/** Function variables stored as secrets, set from the shell environment when present. */
const FUNCTION_VARIABLES = [
  'CONDUIT_SERVICE_SECRET', 'RESEND_API_KEY', 'RESEND_CONTACTS_API_KEY', 'RESEND_SEGMENT_ID', 'FEEDBACK_FROM', 'FEEDBACK_TO',
  'CONDUIT_LOOKUP_SIGNING_KEY', 'CONDUIT_RELAY_SIGNING_KEY', 'CONDUIT_APNS_KEY',
];
/** Function variables that hold nothing secret. */
const PLAIN_VARIABLES = ['CONDUIT_API_ENDPOINT', 'CONDUIT_ABUSE_CHECKS', 'CONDUIT_APNS_KEY_ID', 'CONDUIT_APNS_TEAM_ID', 'CONDUIT_APNS_TOPIC', 'CONDUIT_APNS_ENVIRONMENT'];

async function ensureFunction(): Promise<void> {
  const fns = new Functions(client);
  const settings = {
    functionId: FUNCTION_ID,
    name: 'Conduit API',
    runtime: Runtime.Node22,
    execute: ['users'],
    events: ['users.*.create', 'users.*.delete'],
    // After the backup of the server, because the nightly job deletes.
    schedule: '0 10 * * *',
    timeout: 30,
    enabled: true,
    logging: true,
    entrypoint: 'main.js',
    commands: '',
    scopes: [
      'users.read', 'users.write', 'teams.read', 'teams.write', 'databases.read', 'tables.read', 'rows.read', 'rows.write',
      'buckets.read', 'files.read', 'files.write',
    ] as never[],
  };
  try {
    await fns.get({ functionId: FUNCTION_ID });
    await fns.update(settings);
  } catch (e) {
    if (!missing(e)) throw e;
    await fns.create(settings);
    log(`created function ${FUNCTION_ID}`);
  }
  const vars = await fns.listVariables({ functionId: FUNCTION_ID });
  for (const key of [...FUNCTION_VARIABLES, ...PLAIN_VARIABLES]) {
    const value = env[key];
    if (!value) continue;
    const found = vars.variables.find((v) => v.key === key);
    const secret = !PLAIN_VARIABLES.includes(key);
    if (found) await fns.updateVariable({ functionId: FUNCTION_ID, variableId: found.$id, key, value, secret });
    else await fns.createVariable({ functionId: FUNCTION_ID, variableId: key.toLowerCase().replace(/_/g, '-'), key, value, secret });
  }
  const tarball = await buildFunctionTarball();
  const dep = await fns.createDeployment({ functionId: FUNCTION_ID, code: InputFile.fromPath(tarball, 'api.tar.gz'), activate: true });
  for (let i = 0; i < 300; i++) {
    const d = await fns.getDeployment({ functionId: FUNCTION_ID, deploymentId: dep.$id });
    if (d.status === 'ready') {
      log(`function deployed (${dep.$id})`);
      return;
    }
    if (d.status === 'failed') throw new Error(`deployment failed:\n${d.buildLogs}`);
    await sleep(1000);
  }
  throw new Error('deployment timed out');
}

async function seed(): Promise<void> {
  const deps = {
    store: new AppwriteStore(db),
    files: { put: async () => {}, get: async () => null, delete: async () => {}, staged: async () => null, allowRead: async () => {} },
    directory: { exists: async () => true, emails: async () => new Map<string, string>(), isGone: async () => false, openSince: async () => [] },
    effects: { syncVaultMembership: async () => false, liveVaultsOf: async () => [], newUserProfile: async () => {}, blockAccount: async () => {}, feedbackSubmitted: async () => {}, fileReleased: async () => {} },
  };
  const service = { role: 'service' as const, uid: null, email: null };
  for (const [table, rows] of [['tiers', SEED_TIERS], ['app_config', SEED_CONFIG]] as const) {
    for (const row of rows) {
      const r = await handle({ kind: 'query', op: 'upsert', table, rows: row, ignoreDuplicates: true }, service, deps);
      if (r.body.error) throw new Error(`seed ${table}: ${r.body.error.message}`);
    }
  }
  for (const tier of SEED_TIERS) {
    const byId = [{ column: 'id', op: 'eq' as const, value: tier.id }];
    const found = await handle({ kind: 'query', op: 'select', table: 'tiers', filters: byId }, service, deps);
    if (found.body.error) throw new Error(`seed tiers: ${found.body.error.message}`);
    const [row] = (found.body.data ?? []) as Record<string, unknown>[];
    const features = row ? withSeedFeatures(row.features, tier.features) : null;
    if (features === null) continue;
    const r = await handle({ kind: 'query', op: 'update', table: 'tiers', values: { features }, filters: byId }, service, deps);
    if (r.body.error) throw new Error(`seed tiers: ${r.body.error.message}`);
    log(`tier ${tier.name}: added the feature keys it lacked`);
  }
  log('seeded tiers and app_config');
}

if (preparing) {
  const fns = new Functions(client);
  const table = TABLES.find(spec => spec.name === 'account_deletion_requests')!;
  const id = await prepareRelease({
    project: flags['expected-project'] ?? '',
    deployment: flags['expected-active'] ?? '',
    sha256: flags.sha256 ?? '',
  }, env.APPWRITE_PROJECT_ID!, readFileSync(flags['prepare-release']!), {
    current: async () => (await fns.get({ functionId: FUNCTION_ID })).deploymentId,
    ensureQueue: async () => {
      const read = () => db.getTable({ databaseId: DATABASE_ID, tableId: table.name });
      try {
        return await read();
      } catch (err) {
        if (!missing(err)) throw err;
      }
      await ensureTable(table);
      return read();
    },
    upload: async (bytes, activate) => (await fns.createDeployment({
      functionId: FUNCTION_ID, code: InputFile.fromBuffer(bytes, 'api.tar.gz'), activate,
    })).$id,
  });
  log(`Inactive candidate ${id}. Check build status, variables and recovery plan before separate activation.`);
  process.exit(0);
}

if (!flags['function-only']) {
  await ensureDatabase();
  for (const spec of TABLES) await ensureTable(spec);
  await ensureTable({ name: GUARDS_TABLE, primaryKey: ['$id'], columns: { scope: { type: 'varchar', size: 220, nullable: false }, rev: { type: 'int', nullable: false } }, indexes: [['scope', 'rev']] });
  await ensureBuckets();
}
if (flags.seed) await seed();
if (!flags['skip-function']) await ensureFunction();
log('done');
