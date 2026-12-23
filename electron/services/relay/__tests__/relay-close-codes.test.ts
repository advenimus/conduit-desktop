// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RELAY_CLOSE } from '../relay-link.js';

const VECTOR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'relay', 'src', '__vectors__', 'close-codes.json');

describe("the relay's close codes a link acts on", () => {
  it('are the ones the relay sends', () => {
    const codes = JSON.parse(fs.readFileSync(VECTOR, 'utf-8')) as Record<string, number>;
    expect(RELAY_CLOSE).toEqual({ session: codes.session, plan: codes.plan, link: codes.link, replaced: codes.replaced });
  });
});
