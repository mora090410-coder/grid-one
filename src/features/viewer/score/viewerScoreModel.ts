import type { LiveGameData } from '../../../../types';

export type ViewerScoreTone = 'live' | 'pregame' | 'manual' | 'stale' | 'final';

export interface ViewerScoreAuthority {
  label: string;
  detail: string;
  tone: ViewerScoreTone;
}

export interface ViewerScoreModel {
  periodLabel: string;
  phaseDetail: string | null;
  authority: ViewerScoreAuthority;
  freshness: string | null;
  pollingText: 'Score updates about every three minutes';
}

export const viewerPeriodLabel = (live: LiveGameData | null): string => {
  if (!live) return 'Score unavailable';
  if (live.state === 'post') return 'Final';
  if (live.state === 'pre') return 'Pregame';
  if (live.period > 4 || live.isOvertime) return `OT · ${live.clock || 'In progress'}`;
  return `Q${Math.max(live.period, 1)} · ${live.clock || 'In progress'}`;
};

/** Retain breaks, delays and other provider context; omit ordinary repeated clock/quarter text. */
export const viewerPhaseDetail = (live: LiveGameData | null): string | null => {
  const detail = live?.detail?.trim();
  if (!detail || /^(?:(?:\d{1,2}:\d{2})\s*[-·]\s*)?(?:(?:1st|2nd|3rd|4th|first|second|third|fourth)\s+quarter|Q[1-4]|OT|overtime)$/i.test(detail)) return null;
  if (detail.toLowerCase() === viewerPeriodLabel(live).toLowerCase()) return null;
  return detail;
};

export const viewerAuthorityLabel = (
  live: LiveGameData | null,
  liveStatus: string,
  isSynced: boolean,
): ViewerScoreAuthority => {
  if (!live && liveStatus.startsWith('MANUAL')) {
    return { label: 'Manual · awaiting entry', detail: 'The organizer has scoring authority', tone: 'manual' };
  }
  if (live?.isManual) return { label: 'Manual score', detail: 'Entered by the organizer', tone: 'manual' };
  if (!live) return { label: 'Score unavailable', detail: liveStatus || 'Try again shortly', tone: 'stale' };

  const source = live.sourceName || 'Automatic score';
  if (live.freshness === 'refreshing') return { label: 'Refreshing', detail: `${source} · last known score shown`, tone: 'stale' };
  if (live.freshness === 'offline') return { label: 'Offline · last known', detail: source, tone: 'stale' };
  if (live.freshness === 'rejected') return { label: 'Source rejected', detail: 'Organizer review needed', tone: 'stale' };
  if (live.freshness === 'stale') return { label: 'Stale · last known', detail: source, tone: 'stale' };
  if (live.state === 'post') return { label: 'Final', detail: source, tone: 'final' };
  if (live.state === 'in' && isSynced) return { label: 'Live', detail: source, tone: 'live' };
  if (live.state === 'pre') return { label: 'Pregame', detail: source, tone: 'pregame' };
  return { label: 'Last known score', detail: source, tone: 'stale' };
};

export const formatViewerFreshness = (live: LiveGameData | null): string | null => {
  if (!live?.retrievedAt) return null;
  const timestamp = new Date(live.retrievedAt);
  if (Number.isNaN(timestamp.getTime())) return null;
  return `Checked ${timestamp.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
};

export const buildViewerScoreModel = ({
  live,
  liveStatus,
  isSynced,
}: {
  live: LiveGameData | null;
  liveStatus: string;
  isSynced: boolean;
}): ViewerScoreModel => ({
  periodLabel: viewerPeriodLabel(live),
  phaseDetail: viewerPhaseDetail(live),
  authority: viewerAuthorityLabel(live, liveStatus, isSynced),
  freshness: formatViewerFreshness(live),
  pollingText: 'Score updates about every three minutes',
});

/** A missing score isn't an outage before the scheduled kickoff. */
export function isBeforeViewerKickoff(kickoffAt: string | undefined | null, live: LiveGameData | null, now = Date.now()): boolean {
  return (!live || live.state === 'pre') && Boolean(kickoffAt && Date.parse(kickoffAt) > now);
}
