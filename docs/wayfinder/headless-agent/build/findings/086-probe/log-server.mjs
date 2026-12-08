#!/usr/bin/env node
// PUSH SPIKE (throwaway): takes the phone probe's reports on :8099 and appends each, stamped with the
// Mac's receive time, to the JSONL file named by the first argument.
import fs from 'node:fs';
import http from 'node:http';

const out = process.argv[2];
if (!out) throw new Error('usage: log-server.mjs <out.jsonl>');
http
  .createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let entry;
      try {
        entry = JSON.parse(body);
      } catch {
        entry = { raw: body.slice(0, 500) };
      }
      entry.macMs = Date.now();
      fs.appendFileSync(out, `${JSON.stringify(entry)}\n`);
      res.writeHead(204).end();
    });
  })
  .listen(8099, '0.0.0.0', () => console.log(`probe log on :8099 -> ${out}`));
