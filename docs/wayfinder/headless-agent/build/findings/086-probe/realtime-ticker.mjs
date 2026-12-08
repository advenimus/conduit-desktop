#!/usr/bin/env node
// PUSH SPIKE (throwaway): changes a test user's prefs every few seconds (spikeSeq, spikeSentAtMs) so
// the phone's Realtime probe on the `account` channel sees numbered events. Keeps the other prefs.
//   node realtime-ticker.mjs <api key file> <user id> [every seconds]
import fs from 'node:fs';

const [keyFile, userId, every = '5'] = process.argv.slice(2);
const headers = { 'content-type': 'application/json', 'x-appwrite-project': 'conduit-dev', 'x-appwrite-key': fs.readFileSync(keyFile, 'utf8').trim() };
const url = `http://localhost:8085/v1/users/${userId}/prefs`;
for (let seq = 1; ; seq++) {
  const prefs = await (await fetch(url, { headers })).json();
  const sentAtMs = Date.now();
  const res = await fetch(url, { method: 'PATCH', headers, body: JSON.stringify({ prefs: { ...prefs, spikeSeq: seq, spikeSentAtMs: sentAtMs } }) });
  console.log(JSON.stringify({ seq, sentAtMs, status: res.status }));
  await new Promise((r) => setTimeout(r, Number(every) * 1000));
}
