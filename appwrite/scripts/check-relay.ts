import { probeRelay } from './lib/relay-probe.ts';

try {
  await probeRelay(process.argv[2] ?? '');
  console.log('Relay ready');
} catch (error) {
  console.error(error instanceof Error && /^(Relay |Unexpected public|Expected a public)/.test(error.message)
    ? error.message : 'Relay monitor failed');
  process.exitCode = 1;
}
