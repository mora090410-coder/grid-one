import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchLiveScoreboard } from '../functions/_lib/espnNfl';
import { providerScoreFromEspnSnapshot } from '../functions/_lib/scoreRefresh';
import { onRequestPost as refreshScores } from '../functions/api/scores/refresh';
import { regulationEspnSummary } from './fixtures/espnNfl.fixture';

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

const scoreboardEvent = regulationEspnSummary.header;

const jsonResponse = (body: unknown) => new Response(JSON.stringify(body), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
});

const cdnScoreboardResponse = (events: unknown[]) => jsonResponse({
  content: { sbData: { events } },
});

describe('fetchLiveScoreboard', () => {
  it('loads the live slate through the ESPN CDN scoreboard envelope', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.origin !== 'https://cdn.espn.com' || url.pathname !== '/core/nfl/scoreboard' || url.searchParams.get('xhr') !== '1') {
        return new Response('Access Denied', { status: 403 });
      }
      return jsonResponse({ content: { sbData: { events: [scoreboardEvent] } } });
    });

    const result = await fetchLiveScoreboard(fetchImpl as any);

    expect(result.games.get('401000001')?.snapshot.homeTeam.score).toBe(27);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('avoids an older stable CDN payload using a shared 30-second live request bucket', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_001);
    try {
      const newer = structuredClone(scoreboardEvent);
      const home = newer.competitions[0].competitors.find(team => team.homeAway === 'home')!;
      home.score = '30';
      home.linescores![3].displayValue = '10';
      const urls: URL[] = [];
      const fetchImpl = vi.fn(async (input: string | URL | Request) => {
        const url = new URL(String(input));
        urls.push(url);
        return cdnScoreboardResponse([url.searchParams.has('gridone_live') ? newer : scoreboardEvent]);
      });
      const result = await fetchLiveScoreboard(fetchImpl);
      expect(result.games.get('401000001')?.snapshot.homeTeam.score).toBe(30);
      expect(urls[0].origin).toBe('https://cdn.espn.com');
      expect(urls[0].searchParams.get('gridone_live')).toBe('60000000');
      now.mockReturnValue(1_800_000_029_999);
      await fetchLiveScoreboard(fetchImpl);
      expect(urls[1].toString()).toBe(urls[0].toString());
      now.mockReturnValue(1_800_000_030_000);
      await fetchLiveScoreboard(fetchImpl);
      expect(urls[2].searchParams.get('gridone_live')).toBe('60000001');
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    } finally {
      now.mockRestore();
    }
  });

  it('fetches the scoreboard once and normalizes every parseable event', async () => {
    const fetchImpl = vi.fn(async () => cdnScoreboardResponse([scoreboardEvent, { junk: true }]));

    const result = await fetchLiveScoreboard(fetchImpl as any);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.games.size).toBe(1);
    const entry = result.games.get('401000001');
    expect(entry?.snapshot.state).toBe('post');
    expect(entry?.snapshot.homeTeam.abbr).toBe('WAS');
    expect(entry?.snapshot.awayTeam.abbr).toBe('DAL');
    expect(entry?.snapshot.homeTeam.score).toBe(27);
    expect(entry?.snapshot.awayTeam.score).toBe(24);
  });

  it('treats an event-less payload as a provider failure', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ nope: true }));
    await expect(fetchLiveScoreboard(fetchImpl as any)).rejects.toThrow(/did not contain events/);
  });
});

describe('providerScoreFromEspnSnapshot identity guard', () => {
  const contest = {
    id: 'contest-1',
    game_external_id: '401000001',
    game_starts_at: '2025-09-28T20:25:00.000Z',
    side_team_abbr: 'DAL',
    top_team_abbr: 'WSH',
  };

  it('accepts a matching event and maps away->side, home->top', async () => {
    const { games } = await fetchLiveScoreboard(async () => cdnScoreboardResponse([scoreboardEvent]));
    const entry = games.get('401000001')!;
    const provider = providerScoreFromEspnSnapshot(contest, entry.snapshot, entry.rawEvent);
    expect(provider.score.leftScore).toBe(24);
    expect(provider.score.topScore).toBe(27);
    expect(provider.score.state).toBe('post');
  });

  it('rejects a payload for a different board', async () => {
    const { games } = await fetchLiveScoreboard(async () => cdnScoreboardResponse([scoreboardEvent]));
    const entry = games.get('401000001')!;
    expect(() => providerScoreFromEspnSnapshot(
      { ...contest, side_team_abbr: 'PHI' },
      entry.snapshot,
      entry.rawEvent,
    )).toThrow(/different NFL game/);
  });
});

type AdminScript = {
  claimSlot?: boolean;
  contests?: any[];
};

const buildAdmin = (script: AdminScript) => {
  const rpcCalls: Array<{ name: string; args: any }> = [];
  const rpc = vi.fn(async (name: string, args: any) => {
    rpcCalls.push({ name, args });
    if (name === 'gridone_claim_scheduler_slot') return { data: script.claimSlot !== false, error: null };
    if (name === 'gridone_acquire_score_refresh_lease_v2') {
      return {
        data: [{
          acquired: true,
          authority_generation: 1,
          refresh_sequence: 1,
          refresh_started_at: new Date().toISOString(),
        }],
        error: null,
      };
    }
    if (name === 'gridone_promote_score_snapshot') return { data: true, error: null };
    return { data: null, error: null };
  });
  const from = vi.fn((table: string) => {
    if (table === 'contests') {
      let requiresActivation = false;
      const chain: any = {
        select: vi.fn((projection: string) => {
          requiresActivation = projection.includes('board_activations!inner');
          return chain;
        }),
        not: vi.fn(() => chain),
        in: vi.fn(() => chain),
        gte: vi.fn(() => chain),
        lte: vi.fn(async () => ({ data: (script.contests || []).filter(contest => !requiresActivation || contest.board_activations?.length), error: null })),
      };
      return chain;
    }
    if (table === 'contest_score_state') {
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        maybeSingle: vi.fn(async () => ({ data: { current_snapshot_id: null }, error: null })),
      };
      return chain;
    }
    if (table === 'score_snapshots') {
      const chain: any = {
        insert: vi.fn(() => chain),
        select: vi.fn(() => chain),
        single: vi.fn(async () => ({ data: { id: `snapshot-${Math.random()}` }, error: null })),
      };
      return chain;
    }
    if (table === 'score_provider_payloads') {
      return { insert: vi.fn(async () => ({ error: null })) };
    }
    throw new Error(`Unexpected table ${table}`);
  });
  return { rpc, rpcCalls, from };
};

const cronEnv = {
  CRON_SECRET: 'notification-cron-secret',
  SCORE_CRON_SECRET: 'cron-secret',
  VITE_SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
};

const cronRequest = (secret = 'cron-secret') => new Request('https://example.test/api/scores/refresh', {
  method: 'POST',
  headers: { Authorization: `Bearer ${secret}` },
});

const activeContest = (id: string) => ({
  id,
  published_at: '2025-09-01',
  status: 'published',
  game_external_id: '401000001',
  game_starts_at: '2025-09-28T20:25:00.000Z',
  side_team_abbr: 'DAL',
  top_team_abbr: 'WSH',
  board_activations: [{ id: `activation-${id}` }],
  contest_score_state: [{ scoring_mode: 'automatic', milestones_finalized_at: null }],
});

beforeEach(() => {
  mocks.clients.length = 0;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe.sequential('cron score refresh endpoint', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2025-09-28T21:00:00Z'));
  });
  afterEach(() => vi.restoreAllMocks());
  const alternateGame = {
    game: { id: 500, date: { timestamp: Date.parse('2025-09-28T20:25:00Z') / 1000 }, status: { short: 'HT', timer: null } },
    league: { id: 1 },
    teams: { home: { id: 1, name: 'Washington Commanders' }, away: { id: 2, name: 'Dallas Cowboys' } },
    scores: {
      home: { quarter_1: 7, quarter_2: 10, quarter_3: null, quarter_4: null, overtime: null, total: 17 },
      away: { quarter_1: 7, quarter_2: 7, quarter_3: null, quarter_4: null, overtime: null, total: 14 },
    },
  };

  it.each([
    ['SCORE_CRON_SECRET', { SCORE_CRON_SECRET: undefined }],
    ['SUPABASE_SERVICE_ROLE_KEY', { SUPABASE_SERVICE_ROLE_KEY: undefined }],
    ['VITE_SUPABASE_URL', { VITE_SUPABASE_URL: undefined }],
  ])('logs only the missing scheduler binding name (%s), with a generic public error', async (binding, override) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await refreshScores({ request: cronRequest('untrusted-bearer'), env: { ...cronEnv, ...override } });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Score refresh scheduler is not configured.' });
    expect(log.mock.calls).toEqual([['Score refresh configuration missing:', [binding]]]);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('recovers an ESPN denial through one independent date request for multiple boards', async () => {
    const admin = buildAdmin({ contests: [activeContest('one'), activeContest('two')] });
    mocks.clients.push(admin);
    const fetchSpy = vi.fn(async (input: string | URL | Request) => String(input).includes('api-sports.io')
      ? jsonResponse({ errors: [], response: [alternateGame] })
      : new Response('Access denied', { status: 403 }));
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('crypto', { randomUUID: () => '00000000-0000-4000-8000-000000000000' });
    const response = await refreshScores({ request: cronRequest(), env: { ...cronEnv, API_SPORTS_KEY: 'test-only' } });
    expect(await response.json()).toMatchObject({ active: 2, refreshed: 2, failed: 0 });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const inserts = admin.from.mock.results.map(result => result.value?.insert).filter(Boolean);
    expect(inserts.some(insert => insert.mock.calls.some(([row]: any[]) => row.provider === 'api-sports' && row.side_score === 14 && row.top_score === 17))).toBe(true);
  });

  it('reports complete provider outage as a failed tick without promoting a score', async () => {
    const admin = buildAdmin({ contests: [activeContest('one'), activeContest('two')] });
    mocks.clients.push(admin);
    const fetchSpy = vi.fn(async () => new Response('Denied', { status: 403 }));
    vi.stubGlobal('fetch', fetchSpy);
    const response = await refreshScores({ request: cronRequest(), env: { ...cronEnv, API_SPORTS_KEY: 'test-only' } });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ refreshed: 0, failed: 2 });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(admin.rpcCalls.some(call => call.name === 'gridone_promote_score_snapshot')).toBe(false);
  });

  it('rejects the notification scheduler credential even when both secrets exist', async () => {
    const response = await refreshScores({ request: cronRequest(cronEnv.CRON_SECRET), env: cronEnv });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized.' });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('rejects a wrong or missing cron secret', async () => {
    const response = await refreshScores({ request: cronRequest('wrong'), env: cronEnv, params: {} });
    expect(response.status).toBe(401);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('does nothing when the LIVE_SCORING_ENABLED kill switch is off', async () => {
    const response = await refreshScores({
      request: cronRequest(),
      env: { ...cronEnv, CRON_SECRET: undefined, LIVE_SCORING_ENABLED: 'false' },
      params: {},
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ disabled: true });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('skips the tick when the scheduler slot is not yet due', async () => {
    const admin = buildAdmin({ claimSlot: false });
    mocks.clients.push(admin);
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const response = await refreshScores({
      request: cronRequest(),
      env: { ...cronEnv, SCORE_POLL_SECONDS: '90' },
      params: {},
    });

    await expect(response.json()).resolves.toMatchObject({ skipped: true, pollSeconds: 90 });
    expect(admin.from).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('exits after one database query when no boards are in their game window', async () => {
    const admin = buildAdmin({ contests: [] });
    mocks.clients.push(admin);
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const response = await refreshScores({ request: cronRequest(), env: cronEnv, params: {} });

    await expect(response.json()).resolves.toMatchObject({ active: 0, refreshed: 0 });
    expect(admin.from).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refreshes previously published free boards and still skips manual boards', async () => {
    const admin = buildAdmin({
      contests: [
        { ...activeContest('contest-1'), board_activations: [] },
        { ...activeContest('contest-2'), board_activations: [] },
        { ...activeContest('draft'), status: 'draft', published_at: null },
        { ...activeContest('unlinked'), game_external_id: null },
        { ...activeContest('archived'), status: 'archived' },
        { ...activeContest('expired'), game_starts_at: '2025-09-28T08:59:59Z' },
        {
          ...activeContest('complete'),
          contest_score_state: [{ scoring_mode: 'automatic', milestones_finalized_at: '2025-09-28T21:00:00Z' }],
        },
        {
          ...activeContest('contest-manual'),
          contest_score_state: [{ scoring_mode: 'manual', milestones_finalized_at: null }],
        },
      ],
    });
    mocks.clients.push(admin);
    const fetchSpy = vi.fn(async () => cdnScoreboardResponse([scoreboardEvent]));
    vi.stubGlobal('fetch', fetchSpy);
    // jsdom's crypto lacks randomUUID, which the lease token generation uses.
    vi.stubGlobal('crypto', { randomUUID: () => '00000000-0000-4000-8000-000000000000' });

    const response = await refreshScores({ request: cronRequest(), env: cronEnv, params: {} });

    const body = await response.json();
    expect(body).toMatchObject({ active: 2, refreshed: 2, failed: 0, pollSeconds: 180 });
    // One upstream scoreboard call regardless of how many boards are live.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const leaseCalls = admin.rpcCalls.filter(call => call.name === 'gridone_acquire_score_refresh_lease_v2');
    const promoteCalls = admin.rpcCalls.filter(call => call.name === 'gridone_promote_score_snapshot');
    const pruneCalls = admin.rpcCalls.filter(call => call.name === 'gridone_prune_score_provider_payloads');
    expect(leaseCalls).toHaveLength(2);
    expect(promoteCalls).toHaveLength(2);
    expect(pruneCalls).toHaveLength(1);
  });
});
