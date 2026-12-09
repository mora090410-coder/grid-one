import { describe, expect, it } from 'vitest';
import { formatKickoff } from '../utils/formatKickoff';

describe('kickoff presentation', () => {
  const game = { kickoffAt: '2026-12-11T01:15:00Z', dates: '2026-12-11' };
  it('distinguishes the local evening from the following day in UTC', () => {
    expect(formatKickoff(game, 'America/Chicago')).toMatch(/Thu.*Dec 10.*7:15 PM CST/);
    expect(formatKickoff(game, 'UTC')).toMatch(/Fri.*Dec 11.*1:15 AM UTC/);
  });
  it('preserves a literal date-only fallback, including for an invalid instant', () => {
    expect(formatKickoff({ dates: '2026-12-11' }, 'America/Chicago')).toBe('2026-12-11');
    expect(formatKickoff({ ...game, kickoffAt: 'invalid' })).toBe('2026-12-11');
  });
});
