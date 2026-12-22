import type { ColumnSpec, TableSpec } from './types.ts';

// Ported from the prod Supabase schema (public.*) as of 2026-10-14. Column names, defaults, CHECK
// lists and foreign keys match Postgres so the api function can keep PostgREST semantics.

const uuid = (nullable = false, extra: Partial<ColumnSpec> = {}): ColumnSpec => ({ type: 'uuid', nullable, ...extra });
const newId = (): ColumnSpec => ({ type: 'uuid', nullable: false, default: { kind: 'uuid' } });
const varchar = (size: number, nullable = true, extra: Partial<ColumnSpec> = {}): ColumnSpec => ({ type: 'varchar', size, nullable, ...extra });
const text = (nullable = true): ColumnSpec => ({ type: 'text', nullable });
const longtext = (nullable = true): ColumnSpec => ({ type: 'longtext', nullable });
const int = (nullable = false, def?: number): ColumnSpec => ({ type: 'int', nullable, ...(def === undefined ? {} : { default: { kind: 'value', value: def } }) });
const float = (nullable = true, def?: number): ColumnSpec => ({ type: 'float', nullable, ...(def === undefined ? {} : { default: { kind: 'value', value: def } }) });
const bool = (def: boolean | undefined, nullable = false): ColumnSpec => ({ type: 'bool', nullable, ...(def === undefined ? {} : { default: { kind: 'value', value: def } }) });
const datetime = (nullable = true): ColumnSpec => ({ type: 'datetime', nullable });
const now = (plusSeconds?: number): ColumnSpec => ({ type: 'datetime', nullable: false, default: { kind: 'now', ...(plusSeconds ? { plusSeconds } : {}) } });
const json = (nullable: boolean, def?: unknown, maxJsonBytes?: number): ColumnSpec => ({
  type: 'json', nullable, ...(def === undefined ? {} : { default: { kind: 'value', value: def } }), ...(maxJsonBytes ? { maxJsonBytes } : {}),
});
const oneOf = (values: readonly string[], def?: string, nullable = false): ColumnSpec => ({
  type: 'varchar', size: 32, nullable, oneOf: values, ...(def === undefined ? {} : { default: { kind: 'value', value: def } }),
});
/** How long a new device's request can be answered. The device drops its temporary key after the same time. */
export const DEVICE_REQUEST_SECONDS = 10 * 60;

const stamps = { created_at: now(), updated_at: now() } as const;

const TEAM_ROLES = ['admin', 'member'] as const;
const VAULT_ROLES = ['admin', 'editor', 'viewer'] as const;
export const PAIRING_STATUSES = ['pending', 'active', 'removed'] as const;

export const TABLES: readonly TableSpec[] = [
  {
    name: 'tiers',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      name: varchar(32, false),
      display_name: varchar(64, false),
      description: text(),
      features: json(false, {}),
      sort_order: int(false, 0),
      is_active: bool(true),
      ...stamps,
      price_monthly: float(true, 0),
      price_label: varchar(64),
      stripe_product_id: varchar(64),
      stripe_price_monthly: varchar(64),
      stripe_price_annual: varchar(64),
      price_annual: float(true, 0),
    },
    unique: [['name']],
  },
  {
    name: 'app_config',
    primaryKey: ['key'],
    columns: {
      key: { type: 'varchar', size: 64, nullable: false },
      value: json(false),
      updated_at: now(),
    },
  },
  {
    name: 'user_profiles',
    primaryKey: ['id'],
    columns: {
      id: uuid(),
      display_name: varchar(255),
      tier_id: uuid(true),
      is_team_member: bool(false),
      ...stamps,
      abuse_score: int(false, 0),
      is_suspended: bool(false),
      suspended_reason: text(),
      registration_ip: varchar(64),
      registration_fingerprint: varchar(255),
      stripe_customer_id: varchar(64),
      stripe_subscription_id: varchar(64),
      subscription_status: oneOf(['none', 'active', 'past_due', 'canceled', 'trialing', 'unpaid'], 'none', true),
      subscription_period_end: datetime(),
      cancel_at_period_end: bool(false, true),
      primary_team_id: uuid(true),
      has_used_trial: bool(false),
      trial_ends_at: datetime(),
    },
    unique: [['stripe_customer_id']],
    indexes: [['tier_id'], ['primary_team_id']],
    foreignKeys: [
      { column: 'id', references: 'users', onDelete: 'cascade' },
      { column: 'tier_id', references: 'tiers', onDelete: 'restrict' },
      { column: 'primary_team_id', references: 'teams', onDelete: 'restrict' },
    ],
    embeds: { tier: { column: 'tier_id', table: 'tiers' }, tiers: { column: 'tier_id', table: 'tiers' } },
  },
  {
    name: 'teams',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      name: varchar(255, false),
      slug: varchar(128, false),
      owner_id: uuid(),
      stripe_subscription_id: varchar(64),
      stripe_customer_id: varchar(64),
      max_seats: int(false, 5),
      ...stamps,
      // Nullable: teams made before the column read null, which means not allowed.
      agent_trust_allowed: bool(false, true),
      // Nullable: teams made before the column read null, which means on, as does true.
      agent_memory_allowed: bool(true, true),
    },
    unique: [['slug'], ['stripe_subscription_id']],
    indexes: [['owner_id'], ['stripe_customer_id']],
    foreignKeys: [{ column: 'owner_id', references: 'users', onDelete: 'nobody' }],
  },
  {
    name: 'team_members',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      team_id: uuid(),
      user_id: uuid(),
      role: oneOf(TEAM_ROLES, 'member'),
      joined_at: now(),
    },
    unique: [['team_id', 'user_id']],
    indexes: [['user_id']],
    foreignKeys: [
      { column: 'team_id', references: 'teams', onDelete: 'cascade' },
      { column: 'user_id', references: 'users', onDelete: 'cascade' },
    ],
    embeds: { team: { column: 'team_id', table: 'teams' }, teams: { column: 'team_id', table: 'teams' } },
  },
  {
    name: 'team_invitations',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      team_id: uuid(),
      email: varchar(320, false),
      invited_by: uuid(),
      role: oneOf(TEAM_ROLES, 'member'),
      status: oneOf(['pending', 'accepted', 'declined', 'expired'], 'pending'),
      token: { type: 'varchar', size: 64, nullable: false, default: { kind: 'uuid' } },
      expires_at: now(7 * 24 * 3600),
      created_at: now(),
      responded_at: datetime(),
    },
    unique: [['token']],
    indexes: [['team_id'], ['email']],
    foreignKeys: [
      { column: 'team_id', references: 'teams', onDelete: 'cascade' },
      { column: 'invited_by', references: 'users', onDelete: 'restrict' },
    ],
    embeds: { team: { column: 'team_id', table: 'teams' }, teams: { column: 'team_id', table: 'teams' } },
  },
  {
    name: 'team_vaults',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      team_id: uuid(),
      name: varchar(255, false),
      description: text(),
      created_by: uuid(),
      key_version: int(false, 1),
      rotation_pending: bool(false),
      ...stamps,
    },
    indexes: [['team_id']],
    foreignKeys: [
      { column: 'team_id', references: 'teams', onDelete: 'cascade' },
      { column: 'created_by', references: 'users', onDelete: 'restrict' },
    ],
  },
  {
    name: 'team_vault_members',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      team_vault_id: uuid(),
      user_id: uuid(),
      role: oneOf(VAULT_ROLES, 'editor'),
      added_by: uuid(true),
      created_at: now(),
    },
    unique: [['team_vault_id', 'user_id']],
    indexes: [['user_id']],
    foreignKeys: [
      { column: 'team_vault_id', references: 'team_vaults', onDelete: 'cascade' },
      { column: 'user_id', references: 'users', onDelete: 'cascade' },
      { column: 'added_by', references: 'users', onDelete: 'restrict' },
    ],
    embeds: { team_vaults: { column: 'team_vault_id', table: 'team_vaults' }, team_vault: { column: 'team_vault_id', table: 'team_vaults' } },
  },
  {
    name: 'vault_key_wraps',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      team_vault_id: uuid(),
      user_id: uuid(),
      ephemeral_public_key_b64: text(false),
      encrypted_vek_b64: text(false),
      key_version: int(false, 1),
      created_at: now(),
    },
    unique: [['team_vault_id', 'user_id', 'key_version']],
    indexes: [['user_id']],
    foreignKeys: [
      { column: 'team_vault_id', references: 'team_vaults', onDelete: 'cascade' },
      { column: 'user_id', references: 'users', onDelete: 'cascade' },
    ],
  },
  {
    name: 'vault_folders',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      vault_id: uuid(),
      name: text(false),
      parent_id: uuid(true),
      sort_order: int(false, 0),
      icon: varchar(255),
      color: varchar(64),
      version: int(false, 1),
      updated_by: uuid(true),
      deleted_at: datetime(),
      ...stamps,
    },
    indexes: [['vault_id'], ['parent_id']],
    foreignKeys: [
      { column: 'vault_id', references: 'team_vaults', onDelete: 'cascade' },
      { column: 'parent_id', references: 'vault_folders', onDelete: 'set null' },
      { column: 'updated_by', references: 'users', onDelete: 'restrict' },
    ],
    realtime: 'vault',
    realtimeColumn: 'vault_id',
  },
  {
    name: 'vault_entries',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      vault_id: uuid(),
      name: text(false),
      entry_type: oneOf(['ssh', 'rdp', 'vnc', 'web', 'credential', 'document', 'command']),
      folder_id: uuid(true),
      sort_order: int(false, 0),
      host: text(),
      port: int(true),
      credential_id: uuid(true),
      username: text(),
      domain: text(),
      icon: varchar(255),
      color: varchar(64),
      notes: longtext(),
      password_encrypted: longtext(),
      private_key_encrypted: longtext(),
      config_encrypted: longtext(),
      tags_encrypted: longtext(),
      is_favorite: bool(false),
      version: int(false, 1),
      updated_by: uuid(true),
      deleted_at: datetime(),
      ...stamps,
      credential_type: varchar(64),
      totp_secret_encrypted: longtext(),
      parent_entry_id: uuid(true),
    },
    indexes: [['vault_id'], ['folder_id'], ['parent_entry_id']],
    foreignKeys: [
      { column: 'vault_id', references: 'team_vaults', onDelete: 'cascade' },
      { column: 'folder_id', references: 'vault_folders', onDelete: 'set null' },
      { column: 'parent_entry_id', references: 'vault_entries', onDelete: 'set null' },
      { column: 'updated_by', references: 'users', onDelete: 'restrict' },
    ],
    realtime: 'vault',
    realtimeColumn: 'vault_id',
  },
  {
    name: 'vault_folder_permissions',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      vault_id: uuid(),
      folder_id: uuid(),
      user_id: uuid(),
      role: oneOf(VAULT_ROLES),
      granted_by: uuid(true),
      created_at: now(),
    },
    unique: [['vault_id', 'folder_id', 'user_id']],
    indexes: [['folder_id'], ['user_id']],
    foreignKeys: [
      { column: 'vault_id', references: 'team_vaults', onDelete: 'cascade' },
      { column: 'folder_id', references: 'vault_folders', onDelete: 'cascade' },
      { column: 'user_id', references: 'users', onDelete: 'cascade' },
      { column: 'granted_by', references: 'users', onDelete: 'restrict' },
    ],
    realtime: 'vault',
    realtimeColumn: 'vault_id',
  },
  {
    name: 'vault_password_history',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      vault_id: uuid(),
      entry_id: uuid(),
      username: text(),
      password_encrypted: longtext(),
      changed_at: now(),
      changed_by: uuid(true),
      deleted_at: datetime(),
      created_at: now(),
    },
    indexes: [['vault_id'], ['entry_id']],
    foreignKeys: [
      { column: 'vault_id', references: 'team_vaults', onDelete: 'cascade' },
      { column: 'changed_by', references: 'users', onDelete: 'restrict' },
    ],
    realtime: 'vault',
    realtimeColumn: 'vault_id',
  },
  {
    name: 'vault_audit_log',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      team_id: uuid(),
      team_vault_id: uuid(true),
      actor_id: uuid(),
      actor_email: varchar(320, false),
      action: oneOf([
        'entry_create', 'entry_update', 'entry_delete', 'entry_view', 'folder_create', 'folder_update',
        'folder_delete', 'member_add', 'member_remove', 'member_role_change', 'vault_create', 'vault_delete',
        'vault_access', 'permission_grant', 'permission_revoke', 'invitation_sent', 'invitation_accepted',
        'invitation_declined', 'agent_trust_allowed', 'agent_trust_blocked', 'vault_trust_granted', 'vault_trust_removed',
        'agent_memory_allowed', 'agent_memory_blocked',
      ]),
      target_type: varchar(64),
      target_id: varchar(255),
      target_name: text(),
      details: json(true, {}),
      created_at: now(),
    },
    indexes: [['team_id'], ['team_vault_id'], ['created_at']],
    foreignKeys: [
      { column: 'team_id', references: 'teams', onDelete: 'cascade' },
      { column: 'team_vault_id', references: 'team_vaults', onDelete: 'set null' },
      { column: 'actor_id', references: 'users', onDelete: 'restrict' },
    ],
  },
  {
    name: 'vault_locks',
    primaryKey: ['vault_id'],
    columns: {
      vault_id: uuid(),
      locked_by: uuid(),
      locked_at: now(),
      expires_at: datetime(false),
      device_id: varchar(255),
      user_email: varchar(320),
    },
    foreignKeys: [
      { column: 'vault_id', references: 'team_vaults', onDelete: 'cascade' },
      { column: 'locked_by', references: 'users', onDelete: 'restrict' },
    ],
    realtime: 'vault',
    realtimeColumn: 'vault_id',
  },
  {
    name: 'user_public_keys',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      user_id: uuid(),
      device_id: varchar(255, false),
      device_name: varchar(255),
      public_key_b64: text(false),
      key_type: varchar(32, false, { default: { kind: 'value', value: 'x25519' } }),
      is_active: bool(true),
      created_at: now(),
    },
    unique: [['user_id', 'device_id']],
    foreignKeys: [{ column: 'user_id', references: 'users', onDelete: 'cascade' }],
  },
  {
    name: 'user_key_backups',
    primaryKey: ['user_id'],
    columns: {
      user_id: uuid(),
      encrypted_private_key_b64: text(false),
      kdf_salt_b64: text(false),
      kdf_algorithm: varchar(64, false, { default: { kind: 'value', value: 'pbkdf2-sha256-600k' } }),
      created_at: now(),
    },
    foreignKeys: [{ column: 'user_id', references: 'users', onDelete: 'cascade' }],
  },
  {
    name: 'device_auth_requests',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      user_id: uuid(),
      requesting_device_id: varchar(255, false),
      requesting_device_name: varchar(255, false),
      requesting_public_key_b64: text(false),
      status: oneOf(['pending', 'approved', 'denied', 'expired'], 'pending'),
      encrypted_private_key_b64: text(),
      ephemeral_public_key_b64: text(),
      created_at: now(),
      expires_at: now(DEVICE_REQUEST_SECONDS),
    },
    indexes: [['user_id']],
    foreignKeys: [{ column: 'user_id', references: 'users', onDelete: 'cascade' }],
  },
  {
    name: 'feedback_submissions',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      user_id: uuid(),
      user_email: varchar(320, false),
      type: oneOf(['bug', 'feedback']),
      title: text(false),
      description: longtext(false),
      system_info: json(true),
      log_file_path: text(),
      app_version: varchar(64),
      platform: varchar(32),
      status: oneOf(['new', 'in_progress', 'resolved', 'closed'], 'new'),
      ...stamps,
      screenshot_paths: { type: 'text[]', nullable: true },
    },
    indexes: [['user_id']],
    foreignKeys: [{ column: 'user_id', references: 'users', onDelete: 'cascade' }],
  },
  {
    name: 'personal_vault_sessions',
    primaryKey: ['user_id', 'vault_key', 'device_id'],
    columns: {
      user_id: uuid(),
      vault_key: uuid(),
      device_id: uuid(),
      lease_id: uuid(),
      session_nonce: uuid(),
      device_name: varchar(120, false, { minLength: 1, maxLength: 120 }),
      platform: oneOf(['macos', 'windows', 'linux', 'ios', 'ipados']),
      app_version: varchar(40, true, { maxLength: 40 }),
      file_name: varchar(255, true, { maxLength: 255 }),
      file_id: uuid(true),
      location: varchar(120, true, { maxLength: 120 }),
      status: oneOf(['active', 'released', 'expired', 'displaced'], 'active'),
      acquired_at: now(),
      heartbeat_at: now(),
      expires_at: datetime(false),
      last_active_at: now(),
      busy: json(false, {}, 256),
      flags: json(false, {}, 256),
      displaced_by_device: uuid(true),
      displaced_reason: oneOf(['takeover', 'plan_limit', 'device_cap', 'not_owner', 'update_required'], undefined, true),
      displaced_at: datetime(),
      written_vv: json(false, {}, 1024),
      written_at: datetime(),
      pending_changes: bool(false),
      abandoned_at: datetime(),
    },
    indexes: [['user_id', 'vault_key'], ['user_id', 'status'], ['device_id'], ['heartbeat_at']],
    foreignKeys: [{ column: 'user_id', references: 'users', onDelete: 'cascade' }],
    realtime: 'owner',
    realtimeColumn: 'user_id',
  },
  {
    name: 'personal_vault_owners',
    primaryKey: ['vault_key'],
    columns: {
      vault_key: uuid(),
      owner_id: uuid(true),
      owner_since: datetime(),
      first_seen_at: now(),
      grace_started_at: datetime(),
      released_at: datetime(),
      released_by: uuid(true),
      updated_at: now(),
    },
    indexes: [['owner_id'], ['released_by']],
    foreignKeys: [{ column: 'owner_id', references: 'users', onDelete: 'set null' }],
  },
  {
    name: 'personal_vault_guest_grace',
    primaryKey: ['account_lo', 'account_hi'],
    columns: {
      account_lo: uuid(),
      account_hi: uuid(),
      started_at: now(),
    },
    indexes: [['account_lo'], ['account_hi']],
    foreignKeys: [
      { column: 'account_lo', references: 'users', onDelete: 'cascade' },
      { column: 'account_hi', references: 'users', onDelete: 'cascade' },
    ],
  },
  {
    name: 'device_fingerprints',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      user_id: uuid(),
      fingerprint_hash: varchar(128, false),
      primary_hash: varchar(128, false),
      ip_address: varchar(64),
      platform: varchar(32),
      app_version: varchar(64),
      first_seen_at: now(),
      last_seen_at: now(),
    },
    unique: [['user_id', 'fingerprint_hash']],
    indexes: [['fingerprint_hash'], ['primary_hash'], ['ip_address']],
    foreignKeys: [{ column: 'user_id', references: 'users', onDelete: 'cascade' }],
  },
  {
    name: 'abuse_flags',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      user_id: uuid(),
      flag_type: oneOf(['device_reuse', 'ip_device_correlation', 'rapid_registration', 'disposable_email']),
      severity: oneOf(['info', 'warning', 'critical'], 'warning'),
      details: json(false, {}),
      resolved: bool(false),
      created_at: now(),
    },
    indexes: [['user_id']],
    foreignKeys: [{ column: 'user_id', references: 'users', onDelete: 'cascade' }],
  },
  {
    // The website service records a request for review. Recording it never deletes an account.
    name: 'account_deletion_requests',
    serviceOnly: true,
    primaryKey: ['user_id'],
    columns: {
      user_id: uuid(),
      created_at: now(),
      review_team: bool(false),
      review_billing: bool(false),
    },
    foreignKeys: [{ column: 'user_id', references: 'users', onDelete: 'cascade' }],
  },
  {
    // Sign-in attempt counters for the website (rpc rate_limit_hit); the key is a hash of what is limited.
    name: 'rate_limits',
    primaryKey: ['key'],
    columns: {
      key: { type: 'varchar', size: 36, nullable: false },
      window_start: now(),
      hits: int(false, 0),
      updated_at: now(),
    },
    indexes: [['updated_at']],
  },
  {
    name: 'cloud_files',
    primaryKey: ['bucket', 'path'],
    columns: {
      bucket: varchar(64, false),
      path: varchar(512, false),
      owner_id: uuid(),
      file_id: varchar(36, false),
      size: { type: 'bigint', nullable: false, default: { kind: 'value', value: 0 } },
      mime_type: varchar(128),
      ...stamps,
    },
    indexes: [['bucket', 'owner_id'], ['bucket', 'path']],
    foreignKeys: [{ column: 'owner_id', references: 'users', onDelete: 'cascade' }],
  },
  {
    // A remote paired to a host. The id is the link id the relay routes by; the keys stay on the two
    // devices. A pending row is a pairing whose code has not been confirmed yet and lapses at expires_at.
    name: 'pairings',
    primaryKey: ['id'],
    columns: {
      id: newId(),
      user_id: uuid(),
      host_id: uuid(),
      status: oneOf(PAIRING_STATUSES, 'pending'),
      expires_at: datetime(),
      // Labels only, so a phone can be told apart and removed from any signed-in device.
      host_name: varchar(100),
      remote_name: varchar(100),
      // Written at most once an hour per pairing, never per message.
      last_used_at: datetime(),
      // The record of a removal: when, and the name of the signed-in device it came from.
      removed_at: datetime(),
      removed_from: varchar(100),
      ...stamps,
    },
    indexes: [['user_id', 'status'], ['host_id'], ['status', 'expires_at']],
    foreignKeys: [{ column: 'user_id', references: 'users', onDelete: 'cascade' }],
  },
  {
    // Where a paired phone takes its pushes, one row per pairing. No client reads or writes it: only
    // pairing_push_register (the phone) and push_send (its host) through the function.
    name: 'pairing_push',
    primaryKey: ['pairing_id'],
    columns: {
      pairing_id: uuid(),
      user_id: uuid(),
      host_id: uuid(),
      device_token: varchar(200, false),
      // Which of needs, replied and done the phone wants, in that order, comma separated.
      kinds: varchar(40, false),
      ...stamps,
    },
    indexes: [['user_id', 'host_id'], ['device_token']],
    foreignKeys: [{ column: 'user_id', references: 'users', onDelete: 'cascade' }],
  },
];

export const TABLE_BY_NAME: ReadonlyMap<string, TableSpec> = new Map(TABLES.map((t) => [t.name, t]));

export function tableSpec(name: string): TableSpec {
  const spec = TABLE_BY_NAME.get(name);
  if (!spec) throw new Error(`unknown table ${name}`);
  return spec;
}

export const GUARDS_TABLE = 'guards';
export const DATABASE_ID = 'conduit';
export const BUCKETS = [
  { id: 'vaults', name: 'Cloud vault backups', maxBytes: 10 * 1024 * 1024 },
  { id: 'feedback-logs', name: 'Feedback logs and screenshots', maxBytes: 10 * 1024 * 1024 },
  // Signed-in users may create files here (and only here); the api function moves them into place.
  { id: 'uploads', name: 'Upload staging', maxBytes: 10 * 1024 * 1024, permissions: ['create("users")'] },
] as const;
