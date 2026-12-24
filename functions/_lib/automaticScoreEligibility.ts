// Publication, not a legacy paid activation, grants access to board scoring.
export const AUTOMATIC_SCORE_STATUSES = ['published', 'live', 'final'] as const;
export const SCORE_WINDOW_BEFORE_MS = 30 * 60_000;
export const SCORE_WINDOW_AFTER_MS = 12 * 60 * 60_000;

export const canRefreshBoardScore = (contest: {
  published_at?: string | null;
  status?: string;
  game_external_id?: string | null;
  game_starts_at?: string | null;
  score_test_mode?: boolean;
}, now = Date.now(), allowHistoricalRehearsal = false) => {
  if (!contest.published_at || !AUTOMATIC_SCORE_STATUSES.some(status => status === contest.status)
    || !contest.game_external_id || !contest.game_starts_at) return false;
  const starts = Date.parse(contest.game_starts_at);
  if (!Number.isFinite(starts)) return false;
  return (allowHistoricalRehearsal && contest.score_test_mode === true)
    || (starts >= now - SCORE_WINDOW_AFTER_MS && starts <= now + SCORE_WINDOW_BEFORE_MS);
};
