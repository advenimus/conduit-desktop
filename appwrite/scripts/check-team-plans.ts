import { Client } from 'node-appwrite';
import { functionTransport } from '../src/client/appwrite-transport.ts';
import { ConduitDb } from '../src/client/index.ts';
import { teamsSharingAPlan } from './lib/team-plans.ts';

// Lists every plan that more than one team has, and exits 1 if there is one. Only reads.
// Env: APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY (execution.write), CONDUIT_SERVICE_SECRET.
// Prints IDs only.

const env = process.env;
for (const k of ['APPWRITE_ENDPOINT', 'APPWRITE_PROJECT_ID', 'APPWRITE_API_KEY', 'CONDUIT_SERVICE_SECRET']) {
  if (!env[k]) throw new Error(`${k} is required`);
}

const client = new Client().setEndpoint(env.APPWRITE_ENDPOINT!).setProject(env.APPWRITE_PROJECT_ID!).setKey(env.APPWRITE_API_KEY!);
const shared = await teamsSharingAPlan(new ConduitDb(functionTransport(client, { serviceSecret: env.CONDUIT_SERVICE_SECRET })));
for (const { plan, teams } of shared) console.log(`${plan} is on ${teams.length} teams: ${teams.join(', ')}`);
console.log(`${env.APPWRITE_PROJECT_ID}: ${shared.length} plans on more than one team`);
if (shared.length > 0) process.exitCode = 1;
