import { parseArgs } from 'node:util';
import { Client, TablesDB } from 'node-appwrite';
import { AppwriteStore } from '../src/api/store.ts';
import { appwriteEffects } from '../src/runtime/effects.ts';
import { AppwriteDirectory, AppwriteFiles } from '../src/runtime/services.ts';
import { finishDeletedAccounts } from './lib/deleted-accounts.ts';

// Reports every deleted account that our records still name, and the new accounts with the ID of older
// records: those the nightly run would block, and those somebody has to check. Then the accounts
// without a profile, which the nightly run gives one. It blocks none itself, makes no profile
// and changes nothing unless --apply names the project:
// node scripts/finish-deleted-accounts.ts [--apply <project ID>]
// Env: APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY (users.read, tables.read, rows.read; with --apply
// also rows.write, teams.read, teams.write, files.write). Prints IDs and counts only.

const { values } = parseArgs({ options: { apply: { type: 'string' } } });
const env = process.env;
for (const k of ['APPWRITE_ENDPOINT', 'APPWRITE_PROJECT_ID', 'APPWRITE_API_KEY']) {
  if (!env[k]) throw new Error(`${k} is required`);
}
if (values.apply !== undefined && values.apply !== env.APPWRITE_PROJECT_ID) throw new Error('--apply must name the project in APPWRITE_PROJECT_ID.');

const client = new Client().setEndpoint(env.APPWRITE_ENDPOINT!).setProject(env.APPWRITE_PROJECT_ID!).setKey(env.APPWRITE_API_KEY!);
const store = new AppwriteStore(new TablesDB(client));
const files = new AppwriteFiles(client);
const apply = values.apply !== undefined;
const result = await finishDeletedAccounts({
  deps: { store, files, directory: new AppwriteDirectory(client), effects: appwriteEffects({}, client, store, files) },
  apply,
  log: (line) => console.log(line),
});
console.log(`${env.APPWRITE_PROJECT_ID}: ${result.gone} accounts gone, ${result.unsure} not certain and left alone, ${apply ? `${result.cleaned} cleaned up, ${result.failed} failed` : 'nothing changed (dry run)'}, ${result.reused} new accounts the nightly run would block, ${result.toCheck} new accounts to check by hand, ${result.noProfile} accounts without a profile`);
if (result.failed > 0 || result.unsure > 0) process.exitCode = 1;
