import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ViewerShell from '../src/features/viewer/shell/ViewerShell';
import type { BoardData, GameState, LiveGameData, WinnerResolution } from '../types';

const board: BoardData = {
  topAxis: [0,1,2,3,4,5,6,7,8,9],
  leftAxis: [0,1,2,3,4,5,6,7,8,9],
  squares: Array.from({ length: 100 }, () => []),
  participants: [
    { id: 'p-carrie', displayName: 'Carrie Moss', publicLabel: 'Carrie Moss' },
    { id: 'p-open', displayName: 'OPEN', publicLabel: 'OPEN' },
  ],
};
board.squares[14] = ['Carrie Moss'];
board.squares[34] = ['Carrie Moss'];
board.squares[86] = ['Alex Kim'];

const game: GameState = {
  title: 'GridOne Bowl', meta: '', leftAbbr: 'KC', leftName: 'Kansas City', topAbbr: 'PHI', topName: 'Philadelphia', dates: 'Sep 13', lockTitle: false, lockMeta: false,
};

const live = (overrides: Partial<LiveGameData> = {}): LiveGameData => ({
  leftScore: 21,
  topScore: 14,
  quarterScores: { Q1: { left: 7, top: 0 }, Q2: { left: 7, top: 7 }, Q3: { left: 7, top: 7 }, Q4: { left: 0, top: 0 }, OT: { left: 0, top: 0 } },
  clock: '8:12', period: 3, state: 'in', detail: '3rd quarter', isOvertime: false, sourceName: 'ESPN', retrievedAt: '2026-09-13T20:15:00.000Z', staleAfter: '2026-09-13T20:16:00.000Z', freshness: 'fresh', ...overrides,
});

type ShellProps = React.ComponentProps<typeof ViewerShell>;

const renderShell = (props: Partial<ShellProps> = {}) => render(
  <ViewerShell
    game={game}
    board={board}
    live={live()}
    liveStatus="LIVE"
    isSynced
    highlights={{ quarterWinners: {}, currentLabel: '' }}
    winnerHistory={[]}
    pendingMilestones={[]}
    selectedPlayer=""
    onClearPlayer={vi.fn()}
    onFindSquares={vi.fn()}
    highlightedCoords={null}
    onScenarioFocus={vi.fn()}
    shareCode="ABCDEFGH"
    servicesEnabled
    organizerPreview={false}
    {...props}
  />
);

describe('final motion: one current-winning light', () => {
  it('keeps freshness timestamps out of the winner announcement', () => {
    renderShell();
    expect(screen.getByText(/Score updates about every three minutes/).closest('[role="status"]')).toBeNull();
  });
  it('hands the glow from the on-screen card to the live cell without replaying the sweep', () => {
    let cardOnScreen = true;
    const original = Element.prototype.getBoundingClientRect;
    const boxes = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function(this: Element) {
      if (this.classList.contains('g1-current-card')) return DOMRect.fromRect({ x: 20, y: cardOnScreen ? 120 : -400, width: 300, height: 150 });
      return original.call(this);
    });
    const view = renderShell();
    try {
      expect(view.container.querySelectorAll('.g1-win-focus')).toHaveLength(1);
      expect(view.container.querySelector('.g1-current-card')).toHaveClass('g1-win-focus');
      const sweep = view.container.querySelector('.g1-cell--live .g1-win-sweep');
      expect(sweep).not.toBeNull();
      cardOnScreen = false; fireEvent.scroll(window);
      expect(view.container.querySelectorAll('.g1-win-focus')).toHaveLength(1);
      expect(view.container.querySelector('.g1-cell--live')).toHaveClass('g1-win-focus');
      expect(view.container.querySelector('.g1-cell--live .g1-win-sweep')).toBe(sweep);
    } finally { view.unmount(); boxes.mockRestore(); }
  });
});

describe('liquid viewport observer race',()=>{
 it('uses current geometry when an older observer record arrives after scrolling',()=>{
  let above=false;
  let notify: ((entries:IntersectionObserverEntry[])=>void)|undefined;
  const previous=globalThis.IntersectionObserver;
  const original=Element.prototype.getBoundingClientRect;
  globalThis.IntersectionObserver=class {
   constructor(callback:IntersectionObserverCallback){ notify=entries=>callback(entries,this as unknown as IntersectionObserver); }
   observe(){} disconnect(){}
  } as unknown as typeof IntersectionObserver;
  const boxes=vi.spyOn(Element.prototype,'getBoundingClientRect').mockImplementation(function(this:Element){
   if(this.classList.contains('g1-score-region')) return DOMRect.fromRect({x:0,y:above?-300:100,width:500,height:200});
   if(this.classList.contains('g1-find-region')) return DOMRect.fromRect({x:0,y:above?-160:320,width:500,height:80});
   return original.call(this);
  });
  let view:ReturnType<typeof renderShell>|undefined;
  try {
   view=renderShell();
   above=true;fireEvent.scroll(window);
   expect(screen.getByRole('button',{name:'Score'})).toBeVisible();
   act(()=>notify?.([{isIntersecting:true,boundingClientRect:DOMRect.fromRect({y:100,height:200})} as IntersectionObserverEntry]));
   expect(screen.getByRole('button',{name:'Score'})).toBeVisible();
   above=false;
   act(()=>notify?.([{isIntersecting:false,boundingClientRect:DOMRect.fromRect({y:-300,height:200})} as IntersectionObserverEntry]));
   expect(screen.queryByRole('button',{name:'Score'})).toBeNull();
  } finally {view?.unmount();boxes.mockRestore();globalThis.IntersectionObserver=previous;}
 });
});

describe('liquid glass slice 2: public shell opt-in', () => {
  it('mounts decorative masked grid edges behind the public viewer only', () => {
    const { container } = renderShell();
    expect(container.querySelector('[data-g1-theme="liquid"]')).not.toBeNull();
    const grids = container.querySelectorAll('svg[data-g1-grid]');
    expect(grids).toHaveLength(2);
    for (const grid of grids) {
      expect(grid).toHaveAttribute('aria-hidden', 'true');
      expect(grid.querySelector('mask')).not.toBeNull();
      expect(grid.querySelector('filter feGaussianBlur')).not.toBeNull();
    }
    expect(screen.getByRole('button', { name: 'Find my squares' })).toHaveClass('g1-btn-primary');
  });
  it('leaves the organizer preview on its existing theme', () => {
    const { container } = renderShell({ organizerPreview: true });
    expect(container.querySelector('[data-g1-theme="liquid"]')).toBeNull();
  });
});

describe('liquid glass slice 3: public square materials', () => {
  it('adds permanent numbers and public allocation ownership without replacing grid semantics', () => {
    const labels = Array.from({length:100}, (_,i) => i < 25 ? 'Jamie' : null);
    const { container } = renderShell({ board: {...board, allocationLabels:labels}, winnerHistory:[{milestone:'Q1',topDigit:4,sideDigit:1,participantName:'Carrie Moss',resolvedAt:'2026-09-13T18:00:00Z'}] });
    const cells = screen.getAllByRole('gridcell');
    expect(cells).toHaveLength(100);
    expect(cells[0]).toHaveClass('g1-cell');
    expect(cells[0]).toHaveAttribute('data-g1-seller', 'Jamie');
    expect(cells[0].querySelector('[data-g1-number]')).toHaveTextContent('1');
    expect(container.querySelectorAll('[data-g1-current="true"]')).toHaveLength(1);
    expect(cells.filter(cell=>cell.tabIndex===0)).toHaveLength(1);
    expect(container.querySelectorAll('[data-sticky-axis] .g1-roll-strip')).toHaveLength(20);
    expect(container.querySelector('[data-g1-seller="Private seller"]')).toBeNull();
  });
});

describe('liquid glass slice 4: board-first live layout', () => {
  it('shows a real current-match summary and counts only public allocations', () => {
    const { container } = renderShell({ board:{...board,allocationLabels:Array.from({length:100},(_,i)=>i<25?'Jamie':null)} });
    expect(screen.getByRole('heading', {name:'Current score match'})).toBeVisible();
    expect(container.querySelector('.g1-current-card')).toHaveTextContent('Carrie Moss');
    expect(screen.getByRole('region', {name:'Sellers'})).toHaveTextContent('Jamie');
    expect(screen.getByRole('region', {name:'Sellers'})).toHaveTextContent('25');
  });
});

describe('liquid buyer game day slice 6', () => {
  it('personalizes the glance and square map from the existing viewer identity without a second match card', () => {
    const {container}=renderShell({selectedPlayer:'Carrie Moss'});
    expect(container.querySelector('.g1-current-card')).toBeNull();
    expect(within(screen.getByTestId('game-day-glance')).getByText('Your square matches the current score.')).toBeVisible();
    expect(screen.getByRole('img',{name:'Board map. Your squares and the current matching square.'})).toBeInTheDocument();
    expect(container.querySelectorAll('[data-g1-chip]')).toHaveLength(2);
    expect(container.querySelector('[data-g1-chip]')).toHaveTextContent('15');
  });
  it('does not give stale data a personal winning glow', () => {
    const {container}=renderShell({selectedPlayer:'Carrie Moss',live:live({freshness:'stale'})});
    expect(container.querySelector('.g1-current-card[data-g1-personal-win="true"]')).toBeNull();
  });
});

describe('ViewerShell', () => {
  it('pairs the public score and personal square action in one glance before the board', () => {
    renderShell({ selectedPlayer: 'Carrie Moss' });
    const glance = screen.getByTestId('game-day-glance');
    const summary = within(glance).getByRole('region', { name: 'Carrie Moss square summary' });
    expect(within(glance).getByRole('img', { name: 'Philadelphia 14' })).toBeVisible();
    expect(within(summary).getByRole('button', { name: 'View on board top 4 side 1' })).toBeVisible();
    expect(summary.compareDocumentPosition(screen.getByRole('grid'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(glance).queryByLabelText('Published results')).not.toBeInTheDocument();
  });

  it('renders the unpersonalized stack: identity, score, trust, one primary action, no me language', () => {
    renderShell({ selectedPlayer: '' });
    const firstViewport = screen.getByTestId('viewer-first-viewport');
    expect(within(firstViewport).getByRole('heading', { level: 1, name: 'GridOne Bowl' })).toBeVisible();
    expect(within(firstViewport).getByText('KC at PHI')).toBeVisible();
    expect(within(firstViewport).getByRole('img', { name: 'Kansas City 21' })).toBeInTheDocument();
    expect(within(firstViewport).getByRole('img', { name: 'Philadelphia 14' })).toBeInTheDocument();
    const status = within(within(firstViewport).getByTestId('game-day-glance')).getByRole('status');
    expect(status).toHaveTextContent(/Currently matching/);
    expect(status).toHaveTextContent('Carrie Moss');
    expect(status).toHaveTextContent('PHI 4 across × KC 1 down');
    expect(screen.getByText(/Score updates about every three minutes/)).toBeVisible();
    expect(within(firstViewport).getByRole('button', { name: 'Find my squares' })).toBeVisible();
    expect(firstViewport).not.toHaveTextContent(/payout|makes me win/i);
    expect(screen.getByRole('main', { name: 'GridOne Bowl viewer' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Score/ })).toBeNull();
  });

  it('puts personalized summary and scenarios before winner email', () => {
    renderShell({ selectedPlayer: 'Carrie Moss' });
    const summary = screen.getByRole('region', { name: 'Carrie Moss square summary' });
    const scenarios = screen.getByRole('region', { name: 'What score changes the next result?' });
    const winnerEmail = screen.getByRole('form', { name: 'winner email' });
    expect(summary.compareDocumentPosition(scenarios)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(scenarios.compareDocumentPosition(winnerEmail)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(summary).getByText('2 squares')).toBeVisible();
    expect(within(summary).getByText('Your square matches the current score.')).toBeVisible();
    expect(within(summary).getByRole('button', { name: /View on board top 4 side 1/ })).toBeInTheDocument();
    expect(screen.getByText('Next score: KC Safety +2')).toBeVisible();
    expect(screen.getByText('Just math on the score. Not odds or predictions.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Score/ })).toBeNull();
  });

  it('shows no inert scenarios in pregame and promotes the final record at Final', () => {
    const { rerender } = renderShell({ live: live({ state: 'pre', period: 0, leftScore: 0, topScore: 0 }) });
    expect(screen.queryByRole('button', { name: /Safety|Field goal|Touchdown/ })).toBeNull();
    expect(screen.getByText('Scenarios appear after kickoff.')).toBeVisible();

    rerender(<ViewerShell game={game} board={board} live={live({ state: 'post' })} liveStatus="FINAL" isSynced highlights={{ quarterWinners: {}, currentLabel: '' }} winnerHistory={[]} pendingMilestones={[]} selectedPlayer="Carrie Moss" onClearPlayer={vi.fn()} onFindSquares={vi.fn()} highlightedCoords={null} onScenarioFocus={vi.fn()} shareCode="ABCDEFGH" servicesEnabled organizerPreview={false} />);
    expect(screen.queryByText('What score changes the next result?')).toBeNull();
    const finalRecord = screen.getByRole('region', { name: 'Final record' });
    const grid = screen.getByTestId('viewer-board-grid');
    expect(finalRecord.compareDocumentPosition(grid)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('collapses unselected live outcomes behind a closed disclosure', () => {
    renderShell({ selectedPlayer: '' });
    const disclosure = screen.getByText('All possible next scores').closest('details');
    expect(disclosure).not.toHaveAttribute('open');
    fireEvent.click(screen.getByText('All possible next scores'));
    expect(disclosure).toHaveAttribute('open');
    expect(screen.getAllByText(/Safety \+2/)).toHaveLength(2);
  });

  it('shows stale last-known copy and hides winner email in preview or without a durable participant', () => {
    const { rerender } = renderShell({ live: live({ freshness: 'offline' }), selectedPlayer: 'Carrie Moss' });
    const firstViewportStatus = within(screen.getByTestId('game-day-glance')).getByRole('status');
    expect(firstViewportStatus).toHaveTextContent(/Offline · last known/);
    expect(within(screen.getByTestId('viewer-first-viewport')).getByText(/Last known · /)).toBeVisible();
    expect(screen.getByText(/Using the last-known score checked .* until scoring reconnects\./)).toBeVisible();

    rerender(<ViewerShell game={game} board={board} live={live()} liveStatus="LIVE" isSynced highlights={{ quarterWinners: {}, currentLabel: '' }} winnerHistory={[]} pendingMilestones={[]} selectedPlayer="Carrie Moss" onClearPlayer={vi.fn()} onFindSquares={vi.fn()} highlightedCoords={null} onScenarioFocus={vi.fn()} shareCode="ABCDEFGH" servicesEnabled organizerPreview />);
    expect(screen.queryByRole('form', { name: 'winner email' })).toBeNull();

    rerender(<ViewerShell game={game} board={{ ...board, participants: [] }} live={live()} liveStatus="LIVE" isSynced highlights={{ quarterWinners: {}, currentLabel: '' }} winnerHistory={[]} pendingMilestones={[]} selectedPlayer="Carrie Moss" onClearPlayer={vi.fn()} onFindSquares={vi.fn()} highlightedCoords={null} onScenarioFocus={vi.fn()} shareCode="ABCDEFGH" servicesEnabled organizerPreview={false} />);
    expect(screen.queryByRole('form', { name: 'winner email' })).toBeNull();

    rerender(<ViewerShell game={game} board={{ ...board, participants: [{ id: 'first', displayName: 'Carrie Moss', publicLabel: 'Carrie' }, { id: 'second', displayName: 'Carrie Moss', publicLabel: 'Carrie 2' }] }} live={live()} liveStatus="LIVE" isSynced highlights={{ quarterWinners: {}, currentLabel: '' }} winnerHistory={[]} pendingMilestones={[]} selectedPlayer="Carrie Moss" onClearPlayer={vi.fn()} onFindSquares={vi.fn()} highlightedCoords={null} onScenarioFocus={vi.fn()} shareCode="ABCDEFGH" servicesEnabled organizerPreview={false} />);
    expect(screen.queryByRole('form', { name: 'winner email' })).toBeNull();
  });

  it('renders a region, not a nested main, when used inside the organizer preview', () => {
    renderShell({ organizerPreview: true });
    expect(screen.queryByRole('main')).toBeNull();
    expect(screen.getByRole('region', { name: 'GridOne Bowl viewer' })).toBeInTheDocument();
  });

  it('uses randomized axis digits for View on board focus coordinates', () => {
    const randomized = { ...board, topAxis: [9,8,7,6,5,4,3,2,1,0], leftAxis: [9,8,7,6,5,4,3,2,1,0] };
    const onScenarioFocus = vi.fn();
    renderShell({ board: randomized, selectedPlayer: 'Carrie Moss', onScenarioFocus });
    const target = screen.getByRole('gridcell', { name: /Carrie Moss, coordinate row 2 column 5/ });
    target.scrollIntoView = vi.fn(); // jsdom has no layout/scroll implementation.
    fireEvent.click(screen.getByRole('button', { name: /View on board top 5 side 8/ }));
    expect(target).toHaveFocus();
    expect(target.scrollIntoView).toHaveBeenCalled();
    expect(screen.getByTestId('board-square-detail')).toHaveTextContent('Carrie Moss');
    expect(onScenarioFocus).toHaveBeenCalledWith({ top: 5, left: 8 });
  });

  it('renders the final record with resolved winners and no scenarios', () => {
    const winnerHistory: WinnerResolution[] = [{ milestone: 'FINAL', sideScore: 21, topScore: 14, sideDigit: 1, topDigit: 4, participantName: 'Carrie Moss', resolvedAt: '2026-09-13T22:00:00.000Z' }];
    renderShell({ live: live({ state: 'post' }), liveStatus: 'FINAL', winnerHistory, selectedPlayer: 'Carrie Moss' });
    expect(screen.getByRole('region', { name: 'Final record' })).toHaveTextContent(/Final · Confirmed · Carrie Moss/);
    expect(screen.queryByText('What score changes the next result?')).toBeNull();
  });

  it('offers Share when a handler is provided and never uses feature-flag markers', () => {
    const onShare = vi.fn();
    const { container } = renderShell({ onShare });
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(onShare).toHaveBeenCalled();
    expect(container.querySelector('[data-feature-flag]')).toBeNull();
  });
});

it('keeps the organizer return route available on the finalized public viewer', () => {
  renderShell({ organizerHref: '/boards/owner-board' });
  expect(screen.getByRole('link', { name: 'Manage board' })).toHaveAttribute('href', '/boards/owner-board');
});

it('shows the floating score only after the main score scrolls above the viewport', () => {
  let notify: IntersectionObserverCallback = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { notify = callback; }
    observe() {}
    disconnect = disconnect;
  });
  const view = renderShell();
  const scoreBounds=vi.spyOn(view.container.querySelector('.g1-score-region')!, 'getBoundingClientRect');
  const update = (bottom: number, isIntersecting: boolean) => {
    scoreBounds.mockReturnValue(DOMRect.fromRect({y:bottom-100,height:100}));
    act(() => notify([{ isIntersecting, boundingClientRect: { bottom } } as IntersectionObserverEntry], {} as IntersectionObserver));
  };
  expect(screen.queryByRole('button', { name: /^Score/ })).toBeNull();
  update(400, true);
  expect(screen.queryByRole('button', { name: /^Score/ })).toBeNull();
  update(-1, false);
  expect(screen.getByRole('button', { name: /^Score/ })).toHaveTextContent('KC 21');
  update(400, true);
  expect(screen.queryByRole('button', { name: /^Score/ })).toBeNull();
  view.unmount();
  expect(disconnect).toHaveBeenCalled();
  scoreBounds.mockRestore();
  vi.unstubAllGlobals();
});

it('shows the confirmed Q1 winner during Q2', () => {
  renderShell({ live: live({ period: 2 }), winnerHistory: [{ milestone: 'Q1', topDigit: 0, sideDigit: 0, participantName: 'Demo Family', resolvedAt: '2026-09-10T01:00:00Z' }] });
  expect(screen.getByRole('region', { name: 'Completed results' })).toHaveTextContent('Q1 · Confirmed · Demo Family');
  expect(screen.queryByRole('region', { name: 'Final record' })).toBeNull();
});

describe('ViewerShell quarter-by-quarter numbers', () => {
  const digits = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const reversed = [...digits].reverse();
  const quarterBoard: BoardData = {
    ...board,
    isDynamic: true,
    topAxisByQuarter: { Q1: digits, Q2: digits, Q3: reversed, Q4: digits },
    leftAxisByQuarter: { Q1: digits, Q2: digits, Q3: reversed, Q4: digits },
  };

  it('says when an earlier quarter is on screen and returns to the live numbers in one tap', () => {
    renderShell({ board: quarterBoard, live: live({ period: 4 }) });
    const quarterGroup = screen.getByRole('group', { name: 'Quarter numbers' });
    fireEvent.click(within(quarterGroup).getByRole('button', { name: '3rd' }));
    expect(screen.getByText(/Showing 3rd numbers\. The live square shows only on the current numbers/)).toBeVisible();
    expect(document.querySelector('[data-current="true"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to live numbers' }));
    expect(screen.getByText(/Showing Final numbers \(now\)/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Back to live numbers' })).toBeNull();
    expect(document.querySelector('[data-current="true"]')).not.toBeNull();
  });

  it('View on board finds the square in the live quarter numbers, not the first quarter', () => {
    // Live in Q3, where both axes run 9..0: Carrie's square 34 (row 3, col 4) holds top 5, side 6.
    renderShell({ board: quarterBoard, live: live({ period: 3, topScore: 5, leftScore: 6 }), selectedPlayer: 'Carrie Moss' });
    const target = screen.getByRole('gridcell', { name: /Carrie Moss, coordinate row 4 column 5/ });
    target.scrollIntoView = vi.fn();
    fireEvent.click(screen.getByRole('button', { name: /View on board top 5 side 6/ }));
    expect(target).toHaveFocus();
  });
});

it('keeps identity selection inside the score region and shows selected square numbers', () => {
  const { container } = renderShell({ selectedPlayer: 'Carrie Moss' });
  const score = container.querySelector('.g1-score-region')!;
  expect(within(score as HTMLElement).getByRole('button', { name: 'Choose another name' })).toBeInTheDocument();
  expect(within(score as HTMLElement).getByText('2 squares · 15, 35')).toBeInTheDocument();
});

it('groups pending and empty confirmed results without saying there are no winners', () => {
  renderShell({ pendingMilestones: [{ milestone: 'Q2', topScore: 14, sideScore: 21, topDigit: 4, sideDigit: 1, stableSince: '', lastObservedAt: '', successfulReadCount: 1 }] });
  expect(screen.queryByText('No quarter winners yet.')).not.toBeInTheDocument();
  expect(within(screen.getByLabelText('Published results')).getByRole('heading', { name: 'Pending confirmation' })).toBeInTheDocument();
});

describe('personal link sharing', () => {
  it('renders the personal moment only with a public route code and a selected name', () => {
    const original = renderShell({selectedPlayer:'Carrie Moss'});
    expect(screen.queryByRole('button',{name:'Share my squares'})).not.toBeInTheDocument();
    original.unmount();
    const selected = renderShell({selectedPlayer:'Carrie Moss',personalShareCode:'ABCDEFGH'});
    const summary = screen.getByRole('region',{name:'Carrie Moss square summary'});
    expect(within(summary).getByRole('button',{name:'Share my squares'})).toBeVisible();
    expect(within(summary).getByText('PHI 4 × KC 1 · PHI 4 × KC 3')).toBeVisible();
    selected.unmount();
    renderShell({personalShareCode:'ABCDEFGH'});
    expect(screen.queryByRole('button',{name:'Share my squares'})).not.toBeInTheDocument();
  });
});
