import { readConfig } from './config.ts';
import { jsonLog } from './log.ts';
import { startRelay } from './server.ts';

let config;
try {
  config = readConfig(process.env);
} catch (err) {
  jsonLog('config-error', { message: err instanceof Error ? err.message : 'invalid configuration' });
  process.exit(2);
}

const relay = await startRelay(config);
let stopping = false;

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    jsonLog('stopping', { signal });
    void relay.stop().then(() => process.exit(0));
  });
}
