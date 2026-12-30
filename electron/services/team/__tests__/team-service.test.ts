// @vitest-environment node
// Team invite accept through the website route (docs/PLAN_ENFORCEMENT.md 2.8, 4.9; test D12).
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../env-config.js', () => ({ getEnvConfig: () => ({ websiteUrl: 'https://site.test' }) }));

const { TeamService } = await import('../team-service.js');
const { INVITE_ACCEPT_FALLBACK_MESSAGE } = await import('../invite-accept.js');

interface Invitation {
  token: string;
  status: string;
  email: string;
}

function fakeAuth(invitation: Invitation | null, email = 'me@example.com') {
  const inserts: string[] = [];
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    single: vi.fn(async () => (invitation === null ? { data: null, error: { message: 'none' } } : { data: invitation, error: null })),
    insert: vi.fn(async (): Promise<{ error: { code: string; message: string } | null }> => {
      inserts.push('insert');
      return { error: null };
    }),
    update: vi.fn(() => {
      inserts.push('update');
      return query;
    }),
  };
  const auth = {
    getAuthState: () => ({ isAuthenticated: true, user: { id: 'u1', email } }),
    getAccessToken: vi.fn(async () => 'access-token'),
    refreshSession: vi.fn(async () => ({})),
    getDb: () => ({ from: vi.fn(() => query) }),
  };
  return { auth, query, inserts };
}

function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('TeamService.acceptInvitation', () => {
  it('posts the invitation token with the bearer header, writes no rows itself, and refreshes the plan', async () => {
    const { auth, query, inserts } = fakeAuth({ token: 'inv-token', status: 'pending', email: 'Me@Example.com' });
    const fetchImpl = vi.fn(async () => response(200, { success: true }));
    await new TeamService(auth as never, fetchImpl as unknown as typeof fetch).acceptInvitation('inv-1');
    expect(query.select).toHaveBeenCalledWith('token, status, email');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://site.test/api/team/invite/accept');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: 'Bearer access-token', 'Content-Type': 'application/json' });
    expect(JSON.parse(String(init.body))).toEqual({ token: 'inv-token' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(inserts).toEqual([]);
    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('shows the route error text (S18), or the fallback when there is none', async () => {
    const { auth } = fakeAuth({ token: 't', status: 'pending', email: 'me@example.com' });
    const full = vi.fn(async () => response(409, { error: 'All seats on this team are in use. Ask your team admin to add a seat.' }));
    await expect(new TeamService(auth as never, full as unknown as typeof fetch).acceptInvitation('i')).rejects.toThrow(
      'All seats on this team are in use. Ask your team admin to add a seat.',
    );
    const html = vi.fn(async () => new Response('<html>', { status: 502 }));
    await expect(new TeamService(auth as never, html as unknown as typeof fetch).acceptInvitation('i')).rejects.toThrow(INVITE_ACCEPT_FALLBACK_MESSAGE);
    const offline = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(new TeamService(auth as never, offline as unknown as typeof fetch).acceptInvitation('i')).rejects.toThrow('Could not join the team.');
    expect(auth.refreshSession).not.toHaveBeenCalled();
  });

  it('keeps the pending and email checks before any request', async () => {
    const fetchImpl = vi.fn();
    const answered = fakeAuth({ token: 't', status: 'accepted', email: 'me@example.com' });
    await expect(new TeamService(answered.auth as never, fetchImpl as never).acceptInvitation('i')).rejects.toThrow('Invitation already accepted');
    const other = fakeAuth({ token: 't', status: 'pending', email: 'someone@else.com' });
    await expect(new TeamService(other.auth as never, fetchImpl as never).acceptInvitation('i')).rejects.toThrow('different email address');
    const missing = fakeAuth(null);
    await expect(new TeamService(missing.auth as never, fetchImpl as never).acceptInvitation('i')).rejects.toThrow('Invitation not found');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('TeamService.declineInvitation', () => {
  const declining = (reply: { data: unknown; error: unknown }) => {
    const query = { update: vi.fn(() => query), eq: () => query, select: () => query, maybeSingle: async () => reply };
    return { query, service: new TeamService({ getAuthState: () => ({ user: { id: 'u1' } }), getDb: () => ({ from: () => query }) } as never) };
  };

  it('is done only once the server changed the invitation', async () => {
    const { query, service } = declining({ data: { id: 'inv-1' }, error: null });
    await service.declineInvitation('inv-1');
    expect(query.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'declined' }));
    await expect(declining({ data: null, error: null }).service.declineInvitation('inv-1')).rejects.toThrow('This invitation is no longer open.');
    await expect(declining({ data: null, error: { message: 'down' } }).service.declineInvitation('inv-1')).rejects.toThrow('Failed to decline the invitation: down');
  });
});

describe('TeamService.recordAuditEvent', () => {
  it('rejects with the server code when the server refuses the row, so a caller can act on it', async () => {
    const { auth, query } = fakeAuth(null);
    query.insert.mockResolvedValueOnce({ error: { code: '42501', message: 'the team does not allow agent trust' } });
    const service = new TeamService(auth as never);
    await expect(service.recordAuditEvent({ teamId: 't1', action: 'vault_trust_granted' })).rejects.toMatchObject({ code: '42501' });
  });

  it('resolves when the row is written', async () => {
    const { auth } = fakeAuth(null);
    await expect(new TeamService(auth as never).recordAuditEvent({ teamId: 't1', action: 'vault_trust_removed' })).resolves.toBeUndefined();
  });
});

describe('TeamService.getPendingInvitations', () => {
  it('fails when the invitations cannot be read, instead of answering none', async () => {
    const query = { select: () => query, eq: () => query, gt: async () => ({ data: null, error: { code: 'NETWORK', message: 'fetch failed' } }) };
    const service = new TeamService({ getAuthState: () => ({ isAuthenticated: true, user: { id: 'u1', email: 'me@example.com' } }), getDb: () => ({ from: () => query }) } as never);
    await expect(service.getPendingInvitations()).rejects.toThrow('Failed to read the invitations: fetch failed');
  });
});

describe('TeamService.listTeamVaults', () => {
  const vault = (id: string, teamId: string, name: string) => ({ id, team_id: teamId, name, description: null, created_by: 'u1', created_at: 'c', updated_at: 'u' });
  const office = vault('office', 'ended', 'Office');
  const lab = vault('lab', 'now', 'Lab');

  /** Answers each read from `rows` by table, as the server shows them to u1, with the equality filters applied. */
  function listing(profileTeam: string | null, rows: { teams?: object[]; team_vaults?: object[]; team_vault_members?: object[] }, failing: string | null = null) {
    const tables: Record<string, object[]> = { user_profiles: [{ id: 'u1', primary_team_id: profileTeam }], team_members: [], ...rows };
    const from = (table: string) => {
      let found = (tables[table] ?? []) as Record<string, unknown>[];
      const reply = (data: unknown) => (table === failing ? { data: null, error: { code: 'XX000', message: 'down' } } : { data, error: null });
      const query = {
        select: () => query, order: () => query, limit: () => query,
        eq: (column: string, value: unknown) => { found = found.filter((r) => r[column] === value); return query; },
        in: (column: string, values: unknown[]) => { found = found.filter((r) => values.includes(r[column])); return query; },
        single: async () => reply(found[0] ?? null),
        maybeSingle: async () => reply(found[0] ?? null),
        then: (done: (r: unknown) => unknown) => Promise.resolve(reply(found)).then(done),
      };
      return query;
    };
    return new TeamService({ getAuthState: () => ({ isAuthenticated: true, user: { id: 'u1', email: 'me@example.com' } }), getDb: () => ({ from }) } as never);
  }
  const mine = (v: { id: string }) => ({ team_vault_id: v.id, user_id: 'u1', team_vaults: v });

  it('also lists the vaults of a team that ended when the profile names another team', async () => {
    const service = listing('now', { teams: [{ id: 'now' }], team_vaults: [office, lab], team_vault_members: [mine(office)] });
    expect((await service.listTeamVaults()).map((v) => [v.name, v.team_id, v.member_count])).toEqual([['Lab', 'now', 0], ['Office', 'ended', 1]]);
  });

  it('lists them when the profile names no team, and a vault once however it is found', async () => {
    expect((await listing(null, { team_vaults: [office], team_vault_members: [mine(office)] }).listTeamVaults()).map((v) => v.id)).toEqual(['office']);
    const both = listing('ended', { teams: [{ id: 'ended' }], team_vaults: [office], team_vault_members: [mine(office)] });
    expect((await both.listTeamVaults()).map((v) => v.id)).toEqual(['office']);
  });

  it('leaves out a vault the server no longer shows', async () => {
    const service = listing(null, { team_vault_members: [{ ...mine(office), team_vaults: null }] });
    expect(await service.listTeamVaults()).toEqual([]);
  });

  it.each(['user_profiles', 'teams', 'team_vaults', 'team_vault_members'])('fails when %s cannot be read, instead of leaving vaults out', async (table) => {
    const service = listing('now', { teams: [{ id: 'now' }], team_vaults: [lab], team_vault_members: [mine(office)] }, table);
    await expect(service.listTeamVaults()).rejects.toThrow(/^Failed to read .*: down$/);
  });

  it('fails when the team of someone whose profile names none cannot be looked up', async () => {
    await expect(listing(null, { team_vault_members: [mine(office)] }, 'team_members').listTeamVaults()).rejects.toThrow('Failed to read your team: down');
  });

  it('lists the own vaults of an account without a profile', async () => {
    expect((await listing(null, { user_profiles: [], team_vault_members: [mine(office)] } as never).listTeamVaults()).map((v) => v.id)).toEqual(['office']);
  });
});

describe('TeamService.getMyRole and getMembers', () => {
  const DOWN = { data: null, error: { code: 'NETWORK', message: 'fetch failed' } };
  const member = { id: 'm1', team_id: 't1', user_id: 'u1', role: 'admin', joined_at: 'j', user_email: 'me@example.com', user_display_name: 'Me' };

  /** u1 is on team t1; the role read and the member list answer as given. */
  function service(role: object, members: object = { data: [], error: null }) {
    const from = (table: string) => {
      const answers: Record<string, object> = { user_profiles: { data: { primary_team_id: 't1' }, error: null }, teams: { data: { id: 't1' }, error: null }, team_members: role };
      const query = { select: () => query, eq: () => query, maybeSingle: async () => answers[table], single: async () => answers[table] };
      return query;
    };
    return new TeamService({ getAuthState: () => ({ isAuthenticated: true, user: { id: 'u1' } }), getDb: () => ({ from, rpc: async () => members }) } as never);
  }

  it('answers the role, and none for someone not on the team', async () => {
    expect(await service({ data: { role: 'admin' }, error: null }).getMyRole()).toBe('admin');
    expect(await service({ data: null, error: null }).getMyRole()).toBeNull();
  });

  it('fails when the role cannot be read, instead of answering none', async () => {
    await expect(service(DOWN).getMyRole()).rejects.toThrow('Failed to read your role on the team: fetch failed');
  });

  it('fails when the members cannot be read, instead of answering none', async () => {
    await expect(service({}, DOWN).getMembers()).rejects.toThrow('Failed to read the team members: fetch failed');
    expect(await service({}, { data: [member], error: null }).getMembers()).toEqual([member]);
  });
});

describe('TeamService.getAuditLog', () => {
  it('fails when the log cannot be read, instead of answering an empty one', async () => {
    const query = { select: () => query, eq: () => query, order: () => query, range: async () => ({ data: null, error: { code: 'NETWORK', message: 'fetch failed' } }) };
    const service = new TeamService({ getDb: () => ({ from: () => query }) } as never);
    await expect(service.getAuditLog({ teamId: 't1' })).rejects.toThrow('Failed to read the audit log: fetch failed');
  });
});
