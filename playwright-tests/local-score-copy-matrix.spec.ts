import { expect, test } from '@playwright/test';

const digits = Array.from({ length: 10 }, (_, i) => i);
const shift = (by: number) => [...digits.slice(by), ...digits.slice(0, by)];
const code = 'SCOREQA1';
for (const width of [390, 1280]) for (const perQuarter of [false, true]) {
  test(`signed-out score progression on ${width}px with ${perQuarter ? 'quarter sets' : 'one set'}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.setFixedTime(new Date('2026-12-11T02:25:00Z'));
    const home = perQuarter ? shift(4) : digits;
    const away = perQuarter ? shift(7) : digits;
    const finalIndex = away.indexOf(7) * 10 + home.indexOf(4);
    const squares = Array.from({ length: 100 }, (_, i) => i === finalIndex ? ['Jamie'] : []);
    const board = { topAxis: digits, leftAxis: digits, squares, allowOpenSquares: true, isDynamic: perQuarter,
      ...(perQuarter ? {
        topAxisByQuarter: { Q1: shift(1), Q2: shift(2), Q3: shift(3), Q4: home },
        leftAxisByQuarter: { Q1: shift(2), Q2: shift(3), Q3: shift(4), Q4: away },
      } : {}),
    };
    const score = {
      topScore: 14, leftScore: 17, state: 'in', period: 4, clock: '2:31', detail: 'Fourth quarter', isOvertime: false,
      quarterScores: { Q1: { top: 0, left: 3 }, Q2: { top: 7, left: 7 }, Q3: { top: 7, left: 7 }, Q4: { top: 0, left: 0 }, OT: { top: 0, left: 0 } },
      sourceName: 'ESPN', retrievedAt: '2026-12-11T02:24:00Z', staleAfter: '2026-12-11T02:27:00Z', freshness: 'fresh',
    };
    let result: Array<{ milestone: string; topDigit: number; sideDigit: number; participantName?: string; openSquare?: boolean; resolvedAt: string }> = [];
    await page.route('**/api/**', route => route.fulfill({ status: 404, json: {} }));
    await page.route(`**/api/pools/${code}`, route => route.fulfill({ json: {
      share_code: code, title: 'Lincoln PTO Football Squares', revision: 1, published_at: '2026-12-10T19:00:00Z',
      leftAbbr: 'MIN', leftName: 'Minnesota Vikings', topAbbr: 'NE', topName: 'New England Patriots',
      kickoffAt: '2026-12-11T01:15:00Z', gameExternalId: '401234567',
      board, score, winner_history: result, pending_milestones: [], payoutDescriptions: {}, is_activated: true, locked: false,
    } }));
    await page.route(`**/api/pools/${code}/score`, route => route.fulfill({ json: { score, winnerHistory: result, pendingMilestones: [] } }));
    await page.goto(`/b/${code}`);
    const glance = page.getByTestId('game-day-glance');
    await expect(glance.getByText('Q4 · 2:31', { exact: true })).toBeVisible();
    await expect(glance.getByText('Live', { exact: true })).toBeVisible();
    const cell = page.getByRole('gridcell', { name: /Jamie.*top digit 4.*side digit 7/i });
    await expect(cell).toBeVisible();
    score.freshness = 'stale';
    await page.reload();
    await expect(glance.getByText('Stale · last known', { exact: true })).toBeVisible();
    await expect(glance.getByRole('img', { name: 'New England Patriots 14' })).toBeVisible();
    score.state = 'post';
    score.freshness = 'fresh';
    score.period = 5;
    score.isOvertime = true;
    result = [
      { milestone: 'Q1', topDigit: 0, sideDigit: 3, openSquare: true, resolvedAt: '2026-12-11T01:50:00Z' },
      { milestone: 'FINAL', topDigit: 4, sideDigit: 7, participantName: 'Jamie', resolvedAt: '2026-12-11T02:28:00Z' },
    ];
    await page.reload();
    const final = page.getByRole('region', { name: 'Final record' });
    await expect(final.getByRole('listitem').filter({ hasText: 'Open square' })).toContainText('0 across · 3 down');
    await expect(final.getByRole('listitem').filter({ hasText: 'Jamie' })).toContainText('4 across · 7 down');
    await expect(cell).toBeVisible();
  });
}
