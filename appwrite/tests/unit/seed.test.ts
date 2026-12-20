import { describe, expect, it } from 'vitest';
import { withSeedFeatures } from '../../src/schema/seed.ts';

describe('seeding a tier row that already exists', () => {
  it('adds the feature keys it lacks and keeps every value already set', () => {
    const existing = { cloud_sync_enabled: false, max_cloud_backups: 7 };
    const seed = { cloud_sync_enabled: true, max_cloud_backups: 25, scheduled_chats_enabled: true };
    expect(withSeedFeatures(existing, seed)).toEqual({ cloud_sync_enabled: false, max_cloud_backups: 7, scheduled_chats_enabled: true });
  });

  it('says nothing changes when no key is missing', () => {
    expect(withSeedFeatures({ a: 1, b: false }, { a: 2 })).toBeNull();
  });

  it('treats unreadable stored features as none', () => {
    expect(withSeedFeatures(null, { a: 1 })).toEqual({ a: 1 });
    expect(withSeedFeatures('x', { a: 1 })).toEqual({ a: 1 });
  });
});
