import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { BoardData, GameState, LiveGameData, PendingMilestone, WinnerHighlights, WinnerResolution } from '../../../../types';
import { Base, CapsuleButton, Eyebrow, Glass, Logo } from '../../../design/primitives';
import ViewerBoardGrid from '../board/ViewerBoardGrid';
import GlassGridBackground from '../../../design/liquid/GlassGridBackground';
import { summarizeSellers } from '../../organizer/sellers/sellerLinksModel';
import BoardMap, {type BoardMapState} from '../../../design/liquid/BoardMap';
import {buildBoardGridModel} from '../board/boardGridModel';
import ScoreInstrument from '../score/ScoreInstrument';
import ViewerIsland from './ViewerIsland';
import FindSquaresEntry from '../identity/FindSquaresEntry';
import YourSquaresSummary from '../personal/YourSquaresSummary';
import ScenarioDisclosure from '../scenarios/ScenarioDisclosure';
import WinnerEmailDisclosure from '../notifications/WinnerEmailDisclosure';
import BoardDetailsDisclosure, { CompletedResults, FinalRecord } from '../details/BoardDetailsDisclosure';
import { playersForDigits, quarterForLive, squareIndexForDigits, type ViewerQuarter } from '../scenarios/scenarioModel';
import { hasValidAxes } from '../../../../utils/boardValidation';
import './gameDayGlance.css';

const VIEWER_QUARTER_LABEL = { Q1: '1st', Q2: '2nd', Q3: '3rd', Final: 'Final' } as const;

// Safari may focus a tabindex=-1 ancestor rather than the clicked button. That
// scrolls a long viewer section between mousedown and mouseup, losing the click.
// Keep pointer focus on the actual control without moving the viewport. Keyboard
// navigation and the notch's programmatic section-focus handoff are unchanged.
const focusViewerControlWithoutScroll = (event: React.MouseEvent<HTMLDivElement>) => {
  if (event.defaultPrevented || event.button !== 0 || !(event.target instanceof Element)) return;
  const control = event.target.closest<HTMLButtonElement>('button');
  if (!control || control.disabled || !event.currentTarget.contains(control)) return;
  event.preventDefault();
  control.focus({ preventScroll: true });
};

export interface ViewerShellProps {
  game: GameState;
  board: BoardData;
  live: LiveGameData | null;
  liveStatus: string;
  isSynced: boolean;
  highlights: WinnerHighlights;
  winnerHistory: WinnerResolution[];
  pendingMilestones: PendingMilestone[];
  selectedPlayer: string;
  onClearPlayer: () => void;
  onFindSquares: () => void;
  highlightedCoords: { left: number; top: number } | null;
  onScenarioFocus: (coords: { left: number; top: number } | null) => void;
  locked?: boolean;
  shareCode?: string | null;
  personalShareCode?: string | null;
  servicesEnabled?: boolean;
  organizerPreview?: boolean;
  organizerHref?: string;
  onShare?: () => void;
  /** Demo page chrome: stage light, glass score, framed board. */
  stageChrome?: boolean;
}

const ViewerShell: React.FC<ViewerShellProps> = ({
  game, board, live, liveStatus, isSynced, highlights, winnerHistory, pendingMilestones, selectedPlayer,
  onClearPlayer, onFindSquares, highlightedCoords, onScenarioFocus, locked = false, shareCode, personalShareCode,   servicesEnabled = true, organizerPreview = false, organizerHref, onShare, stageChrome = false,
}) => {
  const [winnerCardVisible, setWinnerCardVisible] = useState(false);
  const boardRef = useRef<HTMLElement>(null);
  const scoreRef = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLDivElement>(null);
  const personalRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const scenariosRef = useRef<HTMLDivElement>(null);
  const visit = (target: React.RefObject<HTMLDivElement | null>) => {
    target.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
    target.current?.focus({ preventScroll: true });
  };
  const activeQuarter = quarterForLive(live);
  const [inspectedQuarter, setInspectedQuarter] = useState<ViewerQuarter | null>(null);
  useEffect(() => { explicitFocus.current = null; setInspectedQuarter(null); setBoardFocus(null); setViewSquareRequest(null); }, [activeQuarter, shareCode]);
  const selectedQuarter = inspectedQuarter ?? activeQuarter;
  const [scoreAboveViewport, setScoreAboveViewport] = useState(false);
  useEffect(() => {
    const target = scoreRef.current;
    if (!target || typeof IntersectionObserver === 'undefined') return;
    const update = (scoreBottom = target.getBoundingClientRect().bottom) => {
      const find = findRef.current?.getBoundingClientRect();
      const overlapsFind = find && find.top < 130 && find.bottom > 0;
      const grid = boardRef.current?.querySelector('[role="grid"]')?.getBoundingClientRect();
      const overlapsGrid = grid && grid.height > 0 && grid.top < 130 && grid.bottom > 0;
      setScoreAboveViewport(scoreBottom <= 0 && !overlapsFind && !overlapsGrid);
    };
    // Observer records can be queued before the latest scroll. Read current
    // viewport geometry so an older entry cannot hide the return control.
    const observer = new IntersectionObserver(() => update());
    observer.observe(target);
    const onScroll = () => update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { observer.disconnect(); window.removeEventListener('scroll', onScroll); };
  }, []);
  const [boardFocus, setBoardFocus] = useState(highlightedCoords);
  const explicitFocus = useRef<{ left: number; top: number } | null>(null);
  const [viewSquareRequest, setViewSquareRequest] = useState<{ row: number; col: number } | null>(null);
  const selectedParticipant = useMemo(() => {
    const matches = board.participants?.filter((participant) => participant.displayName === selectedPlayer) || [];
    return matches.length === 1 ? matches[0] : undefined;
  }, [board.participants, selectedPlayer]);
  const isFinal = live?.state === 'post';
  const isEmpty = !board.squares.some((names) => names.length > 0);
  const showNotification = Boolean(servicesEnabled && !organizerPreview && shareCode && selectedParticipant?.id);
  const yourSquares = useMemo(() => (selectedPlayer ? board.squares.filter((names) => names.includes(selectedPlayer)).length : 0), [board.squares, selectedPlayer]);
  const winsNow = useMemo(() => {
    if (!live || !selectedPlayer) return false;
    return playersForDigits(board, live.topScore % 10, live.leftScore % 10, quarterForLive(live)).includes(selectedPlayer);
  }, [board, live, selectedPlayer]);

  const personalMap = useMemo(() => {
    const model = buildBoardGridModel({selectedQuarter:activeQuarter,board,game,live,highlights,winnerHistory,pendingMilestones,selectedPlayer,highlightedCoords:null,showOpenSquares:false});
    return new Map<number,BoardMapState>(model.cells.flat().map((cell,index):[number,BoardMapState]=>[index,cell.states.includes('current') ? 'live' : cell.states.includes('selected') ? 'mine' : 'neutral']));
  },[activeQuarter,board,game,live,highlights,winnerHistory,pendingMilestones,selectedPlayer]);

  const setFocus = (coords: { left: number; top: number } | null) => {
    setInspectedQuarter(null);
    setBoardFocus(coords ?? explicitFocus.current);
    onScenarioFocus(coords ?? explicitFocus.current);
  };
  const viewSquare = (coords: { left: number; top: number } | null) => {
    explicitFocus.current = coords;
    setFocus(coords);
    if (!coords) return;
    // setFocus returns the board to the live quarter, so look the square up in
    // that quarter's numbers. Another quarter's numbers would point elsewhere.
    const index = squareIndexForDigits(board, coords.top, coords.left, activeQuarter);
    if (index >= 0) setViewSquareRequest({ row: Math.floor(index / 10), col: index % 10 });
  };

  const MainTag: 'section' | 'main' = organizerPreview ? 'section' : 'main';
  const personalSummary = selectedPlayer ? (
    <div ref={personalRef} className="g1-personal-region" tabIndex={-1} onMouseDown={focusViewerControlWithoutScroll}>
      <YourSquaresSummary isSynced={isSynced} board={board} game={game} live={live} selectedPlayer={selectedPlayer} onViewSquare={viewSquare} personalShareCode={personalShareCode} />
    </div>
  ) : null;

  const resultsRegion = (
    <div ref={resultsRef} className={`g1-results-region${isFinal ? ' g1-results-region--final' : ''}`} tabIndex={-1} onMouseDown={focusViewerControlWithoutScroll} aria-label="Published results">
          {isFinal ? <FinalRecord winnerHistory={winnerHistory} game={game} /> : <CompletedResults winnerHistory={winnerHistory} game={game} />}
          {!isFinal && winnerHistory.length === 0 && <p className="font-ui text-[14px] text-fg-2">{stageChrome ? 'This illustration shows current matching, not confirmed quarter results.' : 'No confirmed results yet.'}</p>}

          {pendingMilestones.length > 0 && servicesEnabled && (
            <Glass as="section" padding="md" className="flex flex-col gap-2" aria-labelledby="pending-results-title">
              <h2 id="pending-results-title" className="font-ui text-[15px] font-medium text-fg">Pending confirmation</h2>
              <ul className="flex flex-col gap-1 font-mono tabular-nums text-[14px] text-fg-2">
                {pendingMilestones.map((pending) => (
                  <li key={pending.milestone}>{pending.milestone} · {pending.topScore}-{pending.sideScore} · digits {pending.topDigit}/{pending.sideDigit}</li>
                ))}
              </ul>
            </Glass>
          )}
          </div>
  );
  const scenarioRegion = !isFinal && <div ref={scenariosRef} className="g1-scenarios-region" tabIndex={-1} onMouseDown={focusViewerControlWithoutScroll}><ScenarioDisclosure board={board} game={game} live={live} selectedPlayer={selectedPlayer} servicesEnabled={servicesEnabled} onScenarioFocus={setFocus} onViewSquare={viewSquare} /></div>;
  const boardRegion = (
    <section ref={boardRef} className={`g1-board-region relative flex min-w-0 flex-col gap-4${stageChrome ? ' demo-board-stage' : ''}`} aria-labelledby="viewer-board-title" data-board-locked={locked}>
          {stageChrome && <div className="demo-board-light" aria-hidden="true" />}
          <div className="relative z-[1] flex items-end justify-between gap-3">
            <div className="flex flex-col gap-1">
              <Eyebrow>Published board</Eyebrow>
              <h2 id="viewer-board-title" className="font-display text-[26px] leading-[1.1] text-fg">Board</h2>
            </div>
            <div className="flex items-center gap-2">
              {onShare ? <CapsuleButton variant="quiet" onClick={onShare}>Share</CapsuleButton> : null}
              {organizerPreview && <span className="lg:hidden"><CapsuleButton variant="quiet" onClick={onFindSquares}>Find</CapsuleButton></span>}
            </div>
          </div>
          {board.isDynamic && <div className="flex flex-col gap-2">
            <div role="group" aria-label="Quarter numbers" className="flex flex-wrap gap-2">
              {(['Q1', 'Q2', 'Q3', 'Final'] as const).map((quarter) => <CapsuleButton key={quarter} variant="quiet" aria-pressed={selectedQuarter === quarter} onClick={() => { explicitFocus.current = null; setInspectedQuarter(quarter === activeQuarter ? null : quarter); setBoardFocus(null); }}>{VIEWER_QUARTER_LABEL[quarter]}</CapsuleButton>)}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <p role="status" className="text-sm text-fg-2">New numbers each quarter. Showing {VIEWER_QUARTER_LABEL[selectedQuarter]} numbers{selectedQuarter === activeQuarter ? ' (now)' : '. The live square shows only on the current numbers'}.</p>
              {selectedQuarter !== activeQuarter && <CapsuleButton variant="quiet" onClick={() => { setInspectedQuarter(null); setBoardFocus(null); }}>Back to live numbers</CapsuleButton>}
            </div>
          </div>}
          {!hasValidAxes(board) && <p role="status" className="text-sm text-fg-2">The organizer is still checking the numbers.</p>}
          {isEmpty && !organizerPreview ? (
            <Glass padding="lg" className="text-center font-ui text-[15px] text-fg-2">This board has no assignments yet.</Glass>
          ) : (
            <div className="relative z-[1]"><ViewerBoardGrid winFocus={!organizerPreview && !winnerCardVisible && isSynced && live?.state === 'in' && !['stale','offline','refreshing','rejected'].includes(live.freshness || '')} selectedQuarter={selectedQuarter} board={board} game={game} highlights={highlights} winnerHistory={winnerHistory} pendingMilestones={pendingMilestones} live={live} selectedPlayer={selectedPlayer} highlightedCoords={selectedQuarter === activeQuarter ? boardFocus : null} viewSquareRequest={viewSquareRequest} showOpenSquares={board.allowOpenSquares === true} chrome={stageChrome ? 'stage' : 'default'} /></div>
          )}
          <BoardDetailsDisclosure game={game} board={board} winnerHistory={winnerHistory} pendingMilestones={pendingMilestones} final={false} />
        </section>
  );

  return (
    <Base kind="dark" theme={!organizerPreview ? 'liquid' : undefined} className={organizerPreview ? '' : `g1-page g1-viewer-editorial${stageChrome ? ' g1-demo-page' : ''}${selectedPlayer ? ' g1-personalized' : ''}`}>
      {!organizerPreview && <GlassGridBackground />}
      {!organizerPreview && (
        <header className="g1-viewer-masthead">
          <div><a href="/" aria-label="GridOne home"><Logo variant="horizontal" tone="white" size={27} /></a></div>
        </header>
      )}
      {!organizerPreview && <ViewerIsland key={shareCode || game.title} simulated={stageChrome} requested={scoreAboveViewport} game={game} board={board} live={live} liveStatus={liveStatus} isSynced={isSynced} selectedPlayer={selectedPlayer} yourSquares={yourSquares} winsNow={winsNow}
        winnerHistory={winnerHistory} pendingMilestones={pendingMilestones} onFindSquares={onFindSquares}
        onViewScore={() => visit(scoreRef)} onViewSquares={() => visit(personalRef)} onViewResults={() => visit(resultsRef)} onNextScores={() => visit(scenariosRef)} />}
      <MainTag
        className={`g1-live-layout mx-auto grid w-full max-w-6xl gap-10 px-4 pt-6 pb-16 md:px-6 lg:grid-cols-[minmax(320px,440px)_1fr]`}
        aria-label={`${game.title || 'GridOne board'} viewer`}
      >
        <div data-testid="viewer-first-viewport" className="g1-first-viewport flex min-w-0 flex-col gap-8">
          {organizerHref && <a href={organizerHref} className="inline-flex min-h-11 items-center self-start rounded-control px-3 font-ui text-sm text-fg underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action">Manage board</a>}
          <div ref={scoreRef} className="g1-score-region" tabIndex={-1} onMouseDown={focusViewerControlWithoutScroll}>
            <ScoreInstrument
              identityAction={<div ref={findRef} className="g1-find-region"><FindSquaresEntry selectedPlayer={selectedPlayer} squareNumbers={board.squares.flatMap((names, index) => selectedPlayer && names.includes(selectedPlayer) ? [index + 1] : [])} onFindSquares={onFindSquares} onClearPlayer={onClearPlayer} /></div>}
              glancePersonal={!organizerPreview ? personalSummary : null}
              pendingMilestones={pendingMilestones}
              winFocus={winnerCardVisible}
              onWinnerVisibilityChange={setWinnerCardVisible}
              liquid={!organizerPreview}
              simulated={stageChrome}
              selectedPlayer={selectedPlayer}
              winsNow={winsNow}
              game={game}
              board={board}
              live={live}
              liveStatus={liveStatus}
              isSynced={isSynced}
              headingLevel={organizerPreview ? 'h2' : 'h1'}
            />
          </div>
          {organizerPreview ? (
            <>{resultsRegion}{personalSummary}{scenarioRegion}</>
          ) : (
            <>{isFinal && resultsRegion}{boardRegion}{scenarioRegion}{!isFinal && resultsRegion}</>
          )}
          {showNotification && <div className="g1-notifications-region"><WinnerEmailDisclosure shareCode={shareCode} participantId={selectedParticipant?.id} displayName={selectedPlayer} enabled={showNotification} /></div>}
        </div>

        {organizerPreview && boardRegion}
        {!organizerPreview && !stageChrome && board.allocationLabels?.some(Boolean) && <Glass as="section" className="g1-sellers-region" data-g1-blur="true" aria-label="Sellers">
          <h2 className="g1-label">Sellers</h2>
          <ul>{summarizeSellers(board.allocationLabels, board.squares).map((seller,index)=><li key={seller.label} className="g1-seller-row"><span aria-hidden="true" className="g1-seller-dot" style={{background:`color-mix(in srgb, var(--g1-seller-${index % 6 + 1}) 55%, transparent)`}}/><span>{seller.label}</span><span>{seller.total}</span></li>)}</ul>
        </Glass>}
        {selectedPlayer && !organizerPreview && !stageChrome && <Glass as="section" className="g1-personal-map" aria-label="Your board map">
          <BoardMap label="Board map. Your squares and the current matching square." states={personalMap}/>
          <p className="g1-label">Payments stay between people.</p>
        </Glass>}
      </MainTag>
    </Base>
  );
};

export default ViewerShell;
