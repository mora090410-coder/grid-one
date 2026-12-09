import { expect, test } from '@playwright/test';

const kickoff = '2026-12-11T01:15:00.000Z';
const digits = Array.from({ length: 10 }, (_, i) => i);
const code = 'COPYQA01';

for (const profile of [
  { width: 390, zone: 'America/Chicago', time: /Thu, Dec 10, 7:15\s*PM CST/ },
  { width: 1280, zone: 'America/Los_Angeles', time: /Thu, Dec 10, 5:15\s*PM PST/ },
]) {
  test.describe(`published buyer copy at ${profile.width}px`, () => {
    test.use({ viewport: { width: profile.width, height: 844 }, timezoneId: profile.zone, locale: 'en-US' });
    test('shows local kickoff and no false score warnings before kickoff', async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-12-10T20:00:00.000Z'));
      await page.route('**/api/**', route => route.fulfill({ status: 404, json: {} }));
      const game = {
        share_code: code, title: 'Vikings at Patriots', revision: 1,
        published_at: '2026-12-10T19:00:00.000Z',
        dates: '2026-12-11', kickoffAt: kickoff, gameExternalId: '401234567',
        leftAbbr: 'MIN', leftName: 'Minnesota Vikings',
        topAbbr: 'NE', topName: 'New England Patriots',
        board: { topAxis: digits, leftAxis: digits, squares: Array.from({ length: 100 }, (_, index) => index === 0 ? ['Jamie'] : []), allowOpenSquares: true },
        score: null, winner_history: [], pending_milestones: [],
        payoutDescriptions: {}, is_activated: true, locked: false,
      };
      await page.route(`**/api/pools/${code}`, route => route.fulfill({ json: game }));
      await page.route(`**/api/pools/${code}/score`, route => route.fulfill({ json: { score: null, winnerHistory: [], pendingMilestones: [] } }));
      await page.goto(`/b/${code}`);
      await expect(page.getByRole('heading', { name: 'Vikings at Patriots', exact: true })).toBeVisible();
      await expect(page.getByText(profile.time)).toBeVisible();
      await expect(page.getByText('2026-12-11', { exact: true })).toHaveCount(0);
      await expect(page.getByText(/Last-known score matches|Checked time unavailable|Score unavailable|OFFLINE/i)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Find my squares', exact: true })).toBeVisible();
      await expect(page.getByRole('gridcell')).toHaveCount(100);
      await page.getByRole('button', { name: 'Find my squares', exact: true }).click();
      await page.getByRole('dialog', { name: 'Find my squares' }).getByRole('button', { name: 'Jamie', exact: true }).click();
      await expect(page.getByRole('gridcell', { name: /Jamie/ })).toBeVisible();

      await page.clock.setFixedTime(new Date('2026-12-11T01:20:00.000Z'));
      await page.reload();
      await expect(page.getByTestId('game-day-glance').getByText('Score unavailable', { exact: true })).toBeVisible();
      await expect(page.getByText(/Last-known score matches|Checked time unavailable|OFFLINE/i)).toHaveCount(0);
    });
  });
}
