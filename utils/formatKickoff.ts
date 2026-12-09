import type { GameState } from '../types';

/** Presentation only: prefer the kickoff instant in the viewer's time zone.
 * Without an instant, keep the legacy date verbatim rather than parsing it as UTC.
 */
export function formatKickoff(
  game: Pick<GameState, 'kickoffAt' | 'dates'>,
  timeZone?: string,
): string {
  if (game.kickoffAt) {
    const instant = new Date(game.kickoffAt);
    if (!Number.isNaN(instant.valueOf())) {
      return new Intl.DateTimeFormat(undefined, {
        weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric',
        minute: '2-digit', timeZoneName: 'short', timeZone,
      }).format(instant);
    }
  }
  return game.dates || '';
}
