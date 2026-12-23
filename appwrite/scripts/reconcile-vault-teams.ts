import { parseArgs } from 'node:util';
import { Client, Teams } from 'node-appwrite';
import { functionTransport } from '../src/client/appwrite-transport.ts';
import { ConduitDb } from '../src/client/index.ts';
import { reconcileVaultTeams } from './lib/vault-teams.ts';

// Reports every team vault whose Appwrite team is not exactly its members. Changes nothing unless
// --apply names the project: node scripts/reconcile-vault-teams.ts [--apply <project ID>]
// Env: APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY (execution.write, teams.read), CONDUIT_SERVICE_SECRET.
// Prints IDs only.

const { values } = parseArgs({ options: { apply: { type: 'string' } } });
const env = process.env;
for (const k of ['APPWRITE_ENDPOINT', 'APPWRITE_PROJECT_ID', 'APPWRITE_API_KEY', 'CONDUIT_SERVICE_SECRET']) {
  if (!env[k]) throw new Error(`${k} is required`);
}
if (values.apply !== undefined && values.apply !== env.APPWRITE_PROJECT_ID) throw new Error('--apply must name the project in APPWRITE_PROJECT_ID.');

const client = new Client().setEndpoint(env.APPWRITE_ENDPOINT!).setProject(env.APPWRITE_PROJECT_ID!).setKey(env.APPWRITE_API_KEY!);
const apply = values.apply !== undefined;
const result = await reconcileVaultTeams({
  db: new ConduitDb(functionTransport(client, { serviceSecret: env.CONDUIT_SERVICE_SECRET })),
  teams: new Teams(client),
  apply,
  log: (line) => console.log(line),
});
console.log(`${env.APPWRITE_PROJECT_ID}: ${result.vaults} vaults, ${result.wrong} not right, ${apply ? `${result.repaired} repaired, ${result.failed} failed` : 'nothing changed (dry run)'}`);
if (result.failed > 0) process.exitCode = 1;
