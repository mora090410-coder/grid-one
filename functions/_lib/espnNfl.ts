export type ScheduledGameState = 'pre' | 'in' | 'post';

export interface ScheduledTeam {
  abbr: string;
  name: string;
}

export interface ScheduledGame {
  id: string;
  kickoffAt: string;
  state: ScheduledGameState;
  season: number;
  week: number | string;
  homeTeam: ScheduledTeam;
  awayTeam: ScheduledTeam;
}

export interface EspnTeamScore extends ScheduledTeam {
  score: number;
  quarterScores: {
    Q1: number;
    Q2: number;
    Q3: number;
    Q4: number;
    OT: number;
  };
}

export interface EspnScoreSnapshot {
  eventId: string;
  kickoffAt: string;
  state: ScheduledGameState;
  period: number;
  clock: string;
  detail: string;
  homeTeam: EspnTeamScore;
  awayTeam: EspnTeamScore;
}

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

import { withRetry } from '../../utils/retry';

const ESPN_FETCH_TIMEOUT_MS = 8_000;

const espnRequestInit = (): RequestInit => ({
  headers: { Accept: 'application/json' },
  ...(typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
    ? { signal: AbortSignal.timeout(ESPN_FETCH_TIMEOUT_MS) }
    : {}),
});

const isRetryableEspnError = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false;
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return true;
  const message = error.message.toLowerCase();
  return message.includes('network') || message.includes('timeout') || message.includes('http 5');
};

// One retry keeps the worst case (~2 fetch timeouts + backoff) well inside the
// 45-second score refresh lease.
const ESPN_RETRY_OPTIONS = {
  retries: 1,
  baseDelayMs: 400,
  maxDelayMs: 1_500,
  shouldRetry: isRetryableEspnError,
};

const ESPN_CDN_BASE_URL = 'https://cdn.espn.com/core/nfl';
export const ESPN_SCOREBOARD_URL = `${ESPN_CDN_BASE_URL}/scoreboard?xhr=1`;
// ESPN's Cloudflare-compatible CDN caches stable live URLs for several minutes.
// Share one URL per 30-second window so live reads escape an old cache entry
// without creating a separate upstream cache entry for every board or viewer.
const liveEspnUrl = (url: string) => {
  const requestUrl = new URL(url);
  requestUrl.searchParams.set('gridone_live', String(Math.floor(Date.now() / 30_000)));
  return requestUrl.toString();
};

export const espnSummaryUrl = (eventId: string) =>
  `${ESPN_CDN_BASE_URL}/game?xhr=1&gameId=${encodeURIComponent(eventId)}`;
export const espnScheduleUrl = (year: number, seasonType?: number, week?: number) => {
  const url = new URL(`${ESPN_CDN_BASE_URL}/schedule`);
  url.searchParams.set('xhr', '1');
  url.searchParams.set('year', String(year));
  if (seasonType != null) url.searchParams.set('seasontype', String(seasonType));
  if (week != null) url.searchParams.set('week', String(week));
  return url.toString();
};

const TEAM_ABBREVIATION_ALIASES: Record<string, string> = {
  JAC: 'JAX',
  LA: 'LAR',
  OAK: 'LV',
  SD: 'LAC',
  STL: 'LAR',
  WSH: 'WAS',
};

const NFL_TEAM_ABBREVIATIONS = new Set([
  'ARI', 'ATL', 'BAL', 'BUF', 'CAR', 'CHI', 'CIN', 'CLE',
  'DAL', 'DEN', 'DET', 'GB', 'HOU', 'IND', 'JAX', 'KC',
  'LV', 'LAC', 'LAR', 'MIA', 'MIN', 'NE', 'NO', 'NYG',
  'NYJ', 'PHI', 'PIT', 'SF', 'SEA', 'TB', 'TEN', 'WAS',
]);

export const normalizeTeamAbbreviation = (value: unknown): string => {
  const abbreviation = String(value || '').trim().toUpperCase();
  return TEAM_ABBREVIATION_ALIASES[abbreviation] || abbreviation;
};

const isRecord = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const requireRecord = (value: unknown, message: string): Record<string, any> => {
  if (!isRecord(value)) throw new Error(message);
  return value;
};

const finiteInteger = (value: unknown, message: string): number => {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(number) || Number(number) < 0) throw new Error(message);
  return Number(number);
};

const normalizeState = (value: unknown): ScheduledGameState => {
  if (value === 'pre' || value === 'in' || value === 'post') return value;
  throw new Error('ESPN event did not contain a recognized game state.');
};

const normalizeTeam = (competitor: unknown): ScheduledTeam => {
  const rawCompetitor = requireRecord(competitor, 'ESPN event contained an invalid competitor.');
  const team = requireRecord(rawCompetitor.team, 'ESPN event competitor did not contain a team.');
  const abbr = normalizeTeamAbbreviation(team.abbreviation);
  const name = String(team.displayName || '').trim();
  if (!NFL_TEAM_ABBREVIATIONS.has(abbr) || !name) {
    throw new Error('ESPN event competitor did not contain a canonical NFL team.');
  }
  return { abbr, name };
};

const eventParts = (rawEvent: unknown) => {
  const event = requireRecord(rawEvent, 'ESPN event was malformed.');
  const competition = Array.isArray(event.competitions) ? event.competitions[0] : undefined;
  const normalizedCompetition = requireRecord(competition, 'ESPN event did not contain a competition.');
  const competitors = Array.isArray(normalizedCompetition.competitors)
    ? normalizedCompetition.competitors
    : [];
  const home = competitors.find((candidate) => candidate?.homeAway === 'home');
  const away = competitors.find((candidate) => candidate?.homeAway === 'away');
  if (!home || !away || competitors.length !== 2) {
    throw new Error('ESPN event did not contain one home and one away NFL team.');
  }

  const id = String(event.id || normalizedCompetition.id || '').trim();
  const rawKickoff = normalizedCompetition.date || event.date;
  const kickoff = new Date(rawKickoff);
  const state = normalizedCompetition.status?.type?.state ?? event.status?.type?.state;
  const season = event.season?.year;
  const week = event.week?.number ?? event.week;
  if (!/^\d+$/.test(id)) throw new Error('ESPN event did not contain a valid event ID.');
  if (Number.isNaN(kickoff.getTime())) throw new Error('ESPN event did not contain a valid kickoff.');
  if (!Number.isInteger(season)) throw new Error('ESPN event did not contain a valid season.');
  if ((typeof week !== 'number' && typeof week !== 'string') || String(week).trim() === '') {
    throw new Error('ESPN event did not contain a valid week.');
  }

  return {
    event,
    competition: normalizedCompetition,
    home,
    away,
    id,
    kickoffAt: kickoff.toISOString(),
    state: normalizeState(state),
    season: Number(season),
    week,
  };
};

export const normalizeEspnEvent = (rawEvent: unknown): ScheduledGame => {
  const parts = eventParts(rawEvent);
  return {
    id: parts.id,
    kickoffAt: parts.kickoffAt,
    state: parts.state,
    season: parts.season,
    week: parts.week,
    homeTeam: normalizeTeam(parts.home),
    awayTeam: normalizeTeam(parts.away),
  };
};

const normalizeLineScores = (competitor: Record<string, any>, completedPeriods: number) => {
  const linescores = Array.isArray(competitor.linescores) ? competitor.linescores : [];
  const result = { Q1: 0, Q2: 0, Q3: 0, Q4: 0, OT: 0 };

  const observed = new Set<number>();
  linescores.forEach((line, index) => {
    const period = Number.isInteger(line?.period) ? Number(line.period) : index + 1;
    const points = finiteInteger(
      line?.value ?? line?.displayValue,
      'ESPN event contained invalid period scoring.',
    );
    if (observed.has(period)) throw new Error('ESPN event contained duplicate period scoring.');
    observed.add(period);
    if (period >= 1 && period <= 4) result[`Q${period}` as 'Q1' | 'Q2' | 'Q3' | 'Q4'] = points;
    else if (period >= 5) result.OT += points;
  });

  for (let period = 1; period <= completedPeriods; period += 1) {
    if (!observed.has(period)) throw new Error('ESPN event was missing completed period scoring.');
  }
  return result;
};

const normalizeScoredTeam = (
  competitor: unknown,
  state: ScheduledGameState,
  completedPeriods: number,
): EspnTeamScore => {
  const raw = requireRecord(competitor, 'ESPN event contained an invalid scored team.');
  const quarterScores = normalizeLineScores(raw, completedPeriods);
  const score = state === 'pre' && (raw.score == null || raw.score === '')
    ? 0
    : finiteInteger(raw.score, 'ESPN event contained an invalid total score.');
  const calculated = Object.values(quarterScores).reduce((sum, points) => sum + points, 0);
  if (calculated !== score) throw new Error('ESPN period scoring did not match the total score.');
  return { ...normalizeTeam(raw), score, quarterScores };
};

const scoreSnapshotFromParts = (parts: ReturnType<typeof eventParts>): EspnScoreSnapshot => {
  const status = parts.competition.status || parts.event.status;
  const observedPeriods = [parts.home, parts.away].reduce((highest, competitor) => {
    const linescores = Array.isArray(competitor?.linescores) ? competitor.linescores : [];
    return linescores.reduce((teamHighest: number, line: any, index: number) => {
      const period = Number.isInteger(line?.period) ? Number(line.period) : index + 1;
      return Math.max(teamHighest, period);
    }, highest);
  }, 0);
  const period = finiteInteger(status?.period ?? observedPeriods, 'ESPN event contained an invalid period.');
  const detail = String(status?.type?.detail || status?.type?.description || '');
  // A zero for a future or in-progress period is harmless. A completed
  // quarter needs evidence from both teams before it can produce a winner.
  const completedPeriods = parts.state === 'pre' ? 0
    : parts.state === 'post' ? Math.max(4, period)
      : period === 2 && detail.trim().toLowerCase() === 'halftime' ? 2 : Math.max(0, period - 1);
  return {
    eventId: parts.id,
    kickoffAt: parts.kickoffAt,
    state: parts.state,
    period,
    clock: String(status?.displayClock || ''),
    detail,
    homeTeam: normalizeScoredTeam(parts.home, parts.state, completedPeriods),
    awayTeam: normalizeScoredTeam(parts.away, parts.state, completedPeriods),
  };
};

/**
 * Normalizes an ESPN exact-event summary into team-oriented scoring.
 * Every period after the fourth is accumulated into OT.
 */
export const normalizeEspnScoreSummary = (rawSummary: unknown): EspnScoreSnapshot => {
  const summary = requireRecord(rawSummary, 'ESPN summary was malformed.');
  return scoreSnapshotFromParts(eventParts(summary.header));
};

/** Normalizes a single scoreboard `events[]` entry into the same score shape. */
export const normalizeEspnScoreboardEvent = (rawEvent: unknown): EspnScoreSnapshot =>
  scoreSnapshotFromParts(eventParts(rawEvent));

const parseJsonResponse = async (response: Response, context: string): Promise<any> => {
  if (!response.ok) throw new Error(`${context} failed with HTTP ${response.status}.`);
  try {
    return await response.json();
  } catch {
    throw new Error(`${context} returned invalid JSON.`);
  }
};

export const fetchEspnSummary = async (
  eventId: string,
  fetchImpl: FetchLike = fetch,
  options: { live?: boolean } = {},
): Promise<any | null> => {
  const normalizedId = String(eventId || '').trim();
  if (!/^\d+$/.test(normalizedId)) return null;
  const url = options.live ? liveEspnUrl(espnSummaryUrl(normalizedId)) : espnSummaryUrl(normalizedId);
  return withRetry(async () => {
    const response = await fetchImpl(url, espnRequestInit());
    if (response.status === 400 || response.status === 404) return null;
    const payload = await parseJsonResponse(response, 'ESPN event lookup');
    return payload?.gamepackageJSON;
  }, ESPN_RETRY_OPTIONS);
};

export interface LiveScoreboardResult {
  raw: any;
  /** Live/scheduled games keyed by ESPN event id. Malformed events are dropped. */
  games: Map<string, { snapshot: EspnScoreSnapshot; rawEvent: unknown }>;
}

/**
 * Fetches ESPN's current scoreboard once and normalizes every parseable event.
 * This is the single upstream call the score-refresh cron uses to cover the
 * entire live slate, instead of one /summary request per board.
 */
export const fetchLiveScoreboard = async (
  fetchImpl: FetchLike = fetch,
): Promise<LiveScoreboardResult> => {
  const url = liveEspnUrl(ESPN_SCOREBOARD_URL);
  const payload = await withRetry(async () => {
    const response = await fetchImpl(url, espnRequestInit());
    return parseJsonResponse(response, 'ESPN scoreboard request');
  }, ESPN_RETRY_OPTIONS);
  const scoreboard = payload?.content?.sbData;
  if (!Array.isArray(scoreboard?.events)) {
    throw new Error('ESPN scoreboard response did not contain events.');
  }
  const games = new Map<string, { snapshot: EspnScoreSnapshot; rawEvent: unknown }>();
  for (const event of scoreboard.events) {
    try {
      const snapshot = normalizeEspnScoreboardEvent(event);
      games.set(snapshot.eventId, { snapshot, rawEvent: event });
    } catch {
      // Pro Bowl and auxiliary events are not scoreable NFL matchups.
    }
  }
  return { raw: scoreboard, games };
};

export const fetchScheduledGameById = async (
  eventId: string,
  fetchImpl: FetchLike = fetch,
): Promise<ScheduledGame | null> => {
  const summary = await fetchEspnSummary(eventId, fetchImpl);
  if (!summary) return null;
  const game = normalizeEspnEvent(summary.header);
  if (game.id !== String(eventId).trim()) {
    throw new Error('ESPN event lookup returned a different event.');
  }
  return game;
};

export interface FetchScheduledGamesOptions {
  scope: 'upcoming' | 'completed';
  limit?: number;
  now?: Date;
}

type EspnCalendarWeek = {
  seasonType: number;
  week: number;
  startAt: number;
  endAt: number;
};

const scheduleEvents = (payload: any): unknown[] => {
  const schedule = payload?.content?.schedule;
  if (!isRecord(schedule)) throw new Error('ESPN schedule response did not contain games.');
  return Object.values(schedule).flatMap((day: any) =>
    Array.isArray(day?.games) ? day.games : []);
};

const scheduleCalendar = (payload: any): EspnCalendarWeek[] => {
  const calendar = payload?.content?.calendar;
  if (!Array.isArray(calendar)) return [];
  return calendar.flatMap((season: any) => {
    const seasonType = Number(season?.value);
    if (!Number.isInteger(seasonType) || !Array.isArray(season?.entries)) return [];
    return season.entries.flatMap((entry: any) => {
      const week = Number(entry?.value);
      const startAt = Date.parse(entry?.startDate);
      const endAt = Date.parse(entry?.endDate);
      return Number.isInteger(week) && Number.isFinite(startAt) && Number.isFinite(endAt)
        ? [{ seasonType, week, startAt, endAt }]
        : [];
    });
  });
};

export const fetchScheduledGames = async (
  options: FetchScheduledGamesOptions,
  fetchImpl: FetchLike = fetch,
): Promise<ScheduledGame[]> => {
  if (options.scope !== 'upcoming' && options.scope !== 'completed') {
    throw new Error('Game scope must be upcoming or completed.');
  }
  const limit = options.limit ?? (options.scope === 'completed' ? 5 : 50);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new Error('Game limit must be an integer from 1 to 50.');
  }
  const now = options.now ? new Date(options.now) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error('A valid current time is required.');

  const seasonYear = now.getUTCMonth() < 2 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
  const fetchSchedule = (url: string) => withRetry(async () => {
    const response = await fetchImpl(url, espnRequestInit());
    return parseJsonResponse(response, 'ESPN schedule request');
  }, ESPN_RETRY_OPTIONS);
  const payload = await fetchSchedule(espnScheduleUrl(seasonYear));
  const events = scheduleEvents(payload);
  const games = new Map<string, ScheduledGame>();
  const addEvents = (rawEvents: unknown[]) => rawEvents.forEach((event) => {
    try {
      const game = normalizeEspnEvent(event);
      games.set(game.id, game);
    } catch {
      // The ESPN NFL feed can include the Pro Bowl or malformed auxiliary
      // events. Neither is a selectable 32-team NFL matchup.
    }
  });
  addEvents(events);
  const nowTime = now.getTime();
  const selectGames = () => [...games.values()]
    .filter((game: ScheduledGame) => options.scope === 'upcoming'
      ? game.state === 'pre' && new Date(game.kickoffAt).getTime() >= nowTime
      : game.state === 'post' && new Date(game.kickoffAt).getTime() <= nowTime)
    .sort((left: ScheduledGame, right: ScheduledGame) => {
      const difference = new Date(left.kickoffAt).getTime() - new Date(right.kickoffAt).getTime();
      return options.scope === 'completed' ? -difference : difference;
    });

  const weeks = scheduleCalendar(payload)
    .filter((week) => options.scope === 'upcoming' ? week.endAt >= nowTime : week.startAt <= nowTime)
    .filter((week) => nowTime < week.startAt || nowTime > week.endAt)
    .sort((left, right) => options.scope === 'upcoming'
      ? left.startAt - right.startAt
      : right.endAt - left.endAt);
  for (const week of weeks) {
    if (selectGames().length >= limit) break;
    let weekEvents: unknown[];
    try {
      const weekPayload = await fetchSchedule(espnScheduleUrl(seasonYear, week.seasonType, week.week));
      weekEvents = scheduleEvents(weekPayload);
    } catch (error) {
      // Extra weeks fill the picker, but must not make already verified upcoming
      // games unavailable. Stop at the gap rather than skip to a later slate.
      // With no selectable games (or in completed-game discovery), retain the
      // provider error so callers show Retry instead of a misleading empty list.
      if (options.scope !== 'upcoming' || selectGames().length === 0) throw error;
      console.warn('NFL schedule expansion failed; retaining verified upcoming games.', {
        season: seasonYear, seasonType: week.seasonType, week: week.week,
      });
      break;
    }
    events.push(...weekEvents);
    addEvents(weekEvents);
  }

  if (events.length > 0 && games.size === 0) {
    throw new Error('ESPN schedule response did not contain any valid NFL games.');
  }
  return selectGames().slice(0, limit);
};
