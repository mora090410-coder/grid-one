import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet } from '../functions/api/pools/[id]/score';

const mocks = vi.hoisted(() => {
  const clients: any[] = [];
  const createClient = vi.fn(() => {
    const client = clients.shift();
    if (!client) throw new Error('No scripted Supabase client remains.');
    return client;
  });
  return { clients, createClient };
});

vi.mock('@supabase/supabase-js', () => ({
  createClient: mocks.createClient,
}));

vi.mock('../functions/_lib/winnerNotifications', () => ({
  observeMilestones: vi.fn(),
}));

const env = {
  VITE_SUPABASE_URL: 'https://project.supabase.co',
  VITE_SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
};

const authClient = {
  auth: {
    getUser: vi.fn(async () => ({ data: { user: { id: 'owner-1' } } })),
  },
};

const adminClient = (contest: Record<string, unknown>, { missingSnapshot = false, withdrawn = false } = {}) => {
  const tables: string[] = [];
  const from = vi.fn((table: string) => {
    tables.push(table);
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      is: vi.fn(() => chain),
      in: vi.fn(() => chain),
      maybeSingle: vi.fn(async () => ({
        data: table === 'public_board_snapshots'
          ? withdrawn ? null : { contest_id: contest.id, contest, winner_history: [{ milestone: 'Q1', sideScore: 0, topScore: 0 }] }
          : table === 'contest_score_state'
            ? { scoring_mode: 'automatic', current_snapshot_id: missingSnapshot ? null : 'snapshot-1' }
            : table === 'score_snapshots'
              ? { game_state: 'in', period: 2, side_score: 0, top_score: 0, stale_after: new Date(Date.now() + 60_000).toISOString() }
              : contest,
        error: null,
      })),
    };
    return chain;
  });
  return {
    from,
    rpc: vi.fn(),
    tables,
  };
};

beforeEach(() => {
  mocks.clients.length = 0;
  vi.clearAllMocks();
  vi.stubGlobal('crypto', { randomUUID: () => '00000000-0000-4000-8000-000000000000' });
});

afterEach(() => vi.unstubAllGlobals());

describe.sequential('automatic score publication boundary', () => {
  it('rejects an unpublished organizer board before reading score state', async () => {
    const admin = adminClient({
      id: '11111111-1111-4111-8111-111111111111',
      owner_id: 'owner-1',
      status: 'draft',
      board_activations: [],
    });
    mocks.clients.push(admin, authClient);

    const response = await onRequestGet({
      request: new Request(
        'https://example.test/api/pools/11111111-1111-4111-8111-111111111111/score',
        { headers: { Authorization: 'Bearer owner-token' } },
      ),
      env,
      params: { id: '11111111-1111-4111-8111-111111111111' },
    });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining('Draw and lock'),
    });
    expect(admin.tables).toEqual(['contests']);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it('serves a scoreless Q1 winner on a published free board without an activation row', async () => {
    const admin = adminClient({
      id: 'board-1',
      owner_id: 'owner-1',
      status: 'published',
      published_at: new Date().toISOString(),
      game_external_id: '401000001',
      game_starts_at: new Date().toISOString(),
      board_activations: [],
    });
    mocks.clients.push(admin);

    const response = await onRequestGet({
      request: new Request('https://example.test/api/pools/ABCDEFGH/score'),
      env,
      params: { id: 'ABCDEFGH' },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      score: { period: 2, leftScore: 0, topScore: 0 },
      winnerHistory: [{ milestone: 'Q1', sideScore: 0, topScore: 0 }],
      refreshAttempted: false,
    });
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it('lets an in-window free board with no snapshot reach the refresh lease', async () => {
    const admin = adminClient({
      id: 'board-1', status: 'published', published_at: new Date().toISOString(),
      game_external_id: '401000001', game_starts_at: new Date().toISOString(),
    }, { missingSnapshot: true });
    // A concurrent scheduler owns the lease; the viewer must not fetch.
    admin.rpc.mockResolvedValue({ data: [{ acquired: false }], error: null });
    mocks.clients.push(admin);
    const response = await onRequestGet({
      request: new Request('https://example.test/api/pools/ABCDEFGH/score'),
      env, params: { id: 'ABCDEFGH' },
    });
    expect(response.status).toBe(200);
    expect(admin.rpc).toHaveBeenCalledExactlyOnceWith('gridone_acquire_score_refresh_lease_v2', {
      p_contest_id: 'board-1', p_lease_token: expect.any(String), p_seconds: 45,
    });
    await expect(response.json()).resolves.toMatchObject({ score: null, refreshAttempted: false });
  });

  it.each([
    { status: 'archived' },
    { game_external_id: null },
    { game_starts_at: new Date(Date.now() - 13 * 60 * 60_000).toISOString() },
  ])('does not start a public refresh for %j', async (overrides) => {
    const admin = adminClient({
      id: 'board-1', status: 'published', published_at: new Date().toISOString(),
      game_external_id: '401000001', game_starts_at: new Date().toISOString(),
      ...overrides,
    }, { missingSnapshot: true });
    mocks.clients.push(admin);
    const response = await onRequestGet({
      request: new Request('https://example.test/api/pools/ABCDEFGH/score'),
      env, params: { id: 'ABCDEFGH' },
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ score: null, refreshAttempted: false });
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it('keeps a withdrawn share code invisible', async () => {
    const admin = adminClient({ id: 'board-1', status: 'published' }, { withdrawn: true });
    mocks.clients.push(admin);
    const response = await onRequestGet({
      request: new Request('https://example.test/api/pools/ABCDEFGH/score'),
      env, params: { id: 'ABCDEFGH' },
    });
    expect(response.status).toBe(404);
    expect(admin.tables).toEqual(['public_board_snapshots']);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

});
