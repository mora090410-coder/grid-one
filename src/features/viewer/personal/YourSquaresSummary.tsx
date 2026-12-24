import React from 'react';
import ShareSquareMoment from './ShareSquareMoment';
import { buildSquareMoment } from './squareMoment';
import { RollingDigit } from '../../../design/liquid/RollingDigit';
import type { BoardData, GameState, LiveGameData } from '../../../../types';
import { buildScenarioModel, playersForDigits, quarterForLive } from '../scenarios/scenarioModel';
import { CapsuleButton, Eyebrow, Glass } from '../../../design/primitives';
import { getAxisForQuarter } from '../../../../utils/winnerLogic';
import { hasValidAxes } from '../../../../utils/boardValidation';

interface SquareRow {
  index: number;
  top: number | null;
  left: number | null;
  matchesCurrent: boolean;
  nextLabels: string[];
}

const selectedRows = (board: BoardData, game: Pick<GameState, 'leftAbbr' | 'topAbbr'>, live: LiveGameData | null, selectedPlayer: string): SquareRow[] => {
  if (!selectedPlayer) return [];
  const scenarioModel = buildScenarioModel({ board, game, live });
  return board.squares.flatMap((names, index) => {
    if (!names.includes(selectedPlayer)) return [];
    const row = Math.floor(index / 10);
    const col = index % 10;
    const top = getAxisForQuarter(board, 'top', quarterForLive(live))[col] ?? null;
    const left = getAxisForQuarter(board, 'left', quarterForLive(live))[row] ?? null;
    const matchesCurrent = Boolean(hasValidAxes(board) && live && live.state !== 'pre' && top === live.topScore % 10 && left === live.leftScore % 10);
    const nextLabels = scenarioModel.scenarios
      .filter((scenario) => scenario.top === top && scenario.left === left)
      .map((scenario) => `${scenario.team || 'Team'} ${scenario.label} +${scenario.points}`);
    return [{ index, top, left, matchesCurrent, nextLabels }];
  });
};

export interface YourSquaresSummaryProps {
  board: BoardData;
  game: Pick<GameState, 'leftAbbr' | 'topAbbr'>;
  live: LiveGameData | null;
  selectedPlayer: string;
  isSynced?: boolean;
  personalShareCode?: string | null;
  onViewSquare: (coords: { left: number; top: number } | null) => void;
}

const YourSquaresSummary: React.FC<YourSquaresSummaryProps> = ({ board, game, live, selectedPlayer, isSynced = true, personalShareCode, onViewSquare }) => {
  const [expanded, setExpanded] = React.useState(false);
  const listId = React.useId();
  React.useEffect(() => setExpanded(false), [selectedPlayer]);
  if (!selectedPlayer) return null;
  const rows = selectedRows(board, game, live, selectedPlayer)
    .sort((a, b) => Number(b.matchesCurrent) - Number(a.matchesCurrent));
  const visibleRows = expanded ? rows : rows.slice(0, 4);
  const currentQuarter = quarterForLive(live);
  const currentNames = live ? playersForDigits(board, live.topScore % 10, live.leftScore % 10, currentQuarter) : [];
  const lastKnown = live && !live.isManual && (!isSynced || ['stale', 'offline', 'refreshing', 'rejected'].includes(live.freshness || ''));
  const winsNow = Boolean(live && live.state !== 'pre' && currentNames.includes(selectedPlayer));
  // The one answer a returning buyer wants: what score would make me win next.
  const nextWin = rows.find((row) => row.nextLabels.length)?.nextLabels[0] ?? null;
  const topLabel = game.topAbbr || 'Top';
  const leftLabel = game.leftAbbr || 'Side';
  const period = live?.state === 'post' ? 'Final' : currentQuarter === 'Final' ? '4th / OT' : currentQuarter;
  const moment = personalShareCode ? buildSquareMoment({
    code: personalShareCode, origin: window.location.origin, squares: rows,
    teams: { top: topLabel, left: leftLabel }, digitsReady: hasValidAxes(board),
    period: board.isDynamic ? period : undefined,
  }) : null;


  return (
    <section className="g1-personal-summary g1-glass flex flex-col gap-4" role="region" aria-label={`${selectedPlayer} square summary`}>
      <div className="flex items-baseline justify-between gap-3">
        <Eyebrow>Your squares · {selectedPlayer}</Eyebrow>
        <span className="whitespace-nowrap font-mono tabular-nums text-[15px] text-fg">{rows.length} {rows.length === 1 ? 'square' : 'squares'}</span>
      </div>
      <p className={`flex items-center gap-2 font-ui text-[17px] font-medium ${winsNow ? 'text-fg' : 'text-fg-2'}`}>
        {winsNow && <span aria-hidden="true" data-winner-mark className="inline-block size-2.5 shrink-0 bg-gold" />}
        {!hasValidAxes(board) ? 'Numbers need review before matching your squares.' : !live || live.state === 'pre' ? 'Waiting for score.' : live.state === 'post' ? (winsNow ? 'Your square matches the final score. See confirmed results.' : 'No final score match. See confirmed results.') : lastKnown ? (winsNow ? 'Your square matches the last-known score.' : 'No last-known score match.') : winsNow ? 'Your square matches the current score.' : nextWin ? `No current match. Next matching score: ${nextWin}.` : 'No current score match.'}
      </p>
      <ul id={listId} className="flex flex-col gap-2" aria-label="Your squares">
        {visibleRows.map((row) => (
          <li key={`row-${row.index}`}>
            <Glass padding="md" className="flex flex-wrap items-center justify-between gap-3">
              <span data-g1-chip data-g1-matching={row.matchesCurrent ? 'true' : undefined} aria-hidden="true">{row.index + 1}</span>
              <div className="flex flex-col gap-1 min-w-0">
                <span className="font-mono tabular-nums text-[15px] text-fg"><span className="sr-only">{topLabel} column {row.top} × {leftLabel} row {row.left}</span><span aria-hidden="true">{topLabel} column <RollingDigit value={row.top} index={0} /> × {leftLabel} row <RollingDigit value={row.left} index={1} /></span></span>
                <span className="font-ui text-[14px] text-fg-2">
                  {row.matchesCurrent ? (lastKnown ? 'Matches the last-known score.' : live?.state === 'post' ? 'Matches the final score.' : 'Matches the current score.') : row.nextLabels.length ? `Next score: ${row.nextLabels.join(', ')}` : 'Not one score away yet.'}
                </span>
              </div>
              {hasValidAxes(board) && row.top !== null && row.left !== null && (
                <CapsuleButton variant="quiet" className="g1-viewer-on-board shrink-0 whitespace-nowrap" onClick={() => onViewSquare({ top: row.top as number, left: row.left as number })}>
                  <span aria-hidden="true">View on board</span>
                  <span className="sr-only">View on board top {row.top} side {row.left}</span>
                </CapsuleButton>
              )}
            </Glass>
          </li>
        ))}
      </ul>
      {moment && <ShareSquareMoment key={moment.url + selectedPlayer} moment={moment} indices={rows.map(row => row.index)} />}
      {rows.length > 4 && (
        <CapsuleButton variant="quiet" aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show fewer squares' : `Show all ${rows.length} squares`}
        </CapsuleButton>
      )}
    </section>
  );
};

export default YourSquaresSummary;
