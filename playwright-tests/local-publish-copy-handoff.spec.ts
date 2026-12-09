import { openBoardTask } from './helpers/organizerMocks';
import { expect, test, type Page } from '@playwright/test';

const authStorageKey = 'sb-gridone-test-auth-token';
const ownerId = '11111111-1111-4111-8111-111111111111';

const sessionValue = () => JSON.stringify({
  access_token: 'test-access-token',
  refresh_token: 'test-refresh-token',
  expires_at: Math.floor(Date.now() / 1000) + 60 * 60,
  expires_in: 60 * 60,
  token_type: 'bearer',
  user: {
    id: ownerId,
    aud: 'authenticated',
    role: 'authenticated',
    email: 'organizer@example.test',
    app_metadata: {},
    user_metadata: {},
    created_at: '2026-07-28T00:00:00.000Z',
  },
});

const installOrganizerSession = async (page: Page) => {
  await page.addInitScript(({ key, value }) => {
    window.localStorage.setItem(key, value);
  }, { key: authStorageKey, value: sessionValue() });
};

const scheduledGame = {
  id: '401772510',
  kickoffAt: '2026-09-13T17:00:00.000Z',
  state: 'pre',
  season: 2026,
  week: 1,
  awayTeam: { abbr: 'DAL', name: 'Dallas Cowboys' },
  homeTeam: { abbr: 'WAS', name: 'Washington Commanders' },
};

/** Owner-only requests the workspace makes on every board route. */
const installOrganizerSupport = async (page: Page) => {
  await page.route('**/rest/v1/contest_entries*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: '[]',
  }));
  await page.route('**/api/billing/status', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ tier: 'free', used: 0, allowance: 1 }),
  }));
  await page.route('**/api/nfl/games?**', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ games: [scheduledGame] }),
  }));
};

test('organizer copied public link carries the saved title to a signed-out phone', async ({ page, browser, baseURL }) => {
  await installOrganizerSession(page);
  const boardId = ownerId;
  const fullBoard = {
    leftAxis: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    topAxis: [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
    squares: Array.from({ length: 100 }, (_, i) => i === 0 ? ['Jamie'] : ['Riley']),
    participants: [{ id: 'p-jamie', displayName: 'Jamie', publicLabel: 'Jamie' }],
    isDynamic: false,
  };
  const score = {
    leftScore: 0,
    topScore: 0,
    quarterScores: {
      Q1: { left: 0, top: 0 },
      Q2: { left: 0, top: 0 },
      Q3: { left: 0, top: 0 },
      Q4: { left: 0, top: 0 },
      OT: { left: 0, top: 0 },
    },
    clock: '',
    period: 0,
    state: 'pre',
    detail: 'Scheduled',
    isOvertime: false,
    sourceName: 'ESPN',
    retrievedAt: '2026-09-01T00:00:00.000Z',
    staleAfter: '2099-09-01T00:00:00.000Z',
    freshness: 'fresh',
  };
  const requestOrder: string[] = [];
  let savedTitle = '';

  await page.route(`**/api/pools/${boardId}`, async (route) => {
    if (route.request().method() === 'PUT') {
      requestOrder.push('save');
      const payload = route.request().postDataJSON();
      savedTitle = payload.game.title;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, revision: 2 }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: boardId,
        share_code: 'ABCDEFGH',
        owner_id: ownerId,
        title: 'Original title',
        status: 'ready',
        revision: 1,
        meta: 'Fundraiser',
        gameExternalId: scheduledGame.id,
        kickoffAt: scheduledGame.kickoffAt,
        dates: '2026-09-13',
        leftAbbr: 'DAL',
        leftName: 'Dallas Cowboys',
        topAbbr: 'WAS',
        topName: 'Washington Commanders',
        payoutDescriptions: {},
        board: fullBoard,
        score,
        is_activated: true,
        locked: false,
        published_at: null,
        winner_history: [],
      }),
    });
  });
  await page.route(`**/api/pools/${boardId}/score`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ score, winnerHistory: [] }),
  }));
  let publishedRevision: unknown = null;
  let published = false;
  await page.route(`**/api/pools/${boardId}/publish`, (route) => {
    requestOrder.push('publish');
    publishedRevision = route.request().postDataJSON()?.revision;
    published = true;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ published: true, shareCode: 'ABCDEFGH', viewerUrl: '/b/ABCDEFGH', revision: 3, tier: 'free', used: 1, allowance: 1 }),
    });
  });
  await installOrganizerSupport(page);

  await page.goto(`/boards/${boardId}`);
  await expect(page.getByRole('main', { name: 'Original title workspace' })).toBeVisible();
  await openBoardTask(page, 'Game & settings');
  await page.getByLabel('Board name').fill('Lincoln PTO Football Squares');
  await page.getByLabel('Board name').press('Enter');
  await page.getByRole('dialog', { name: 'Game & settings', exact: true }).getByRole('button', { name: 'Close', exact: true }).click();

  await page.getByRole('button', { name: 'Next: Preview and publish', exact: true }).click();
  await page.getByRole('dialog', { name: 'Private preview — sharing is off' }).getByRole('button', { name: 'Review and publish', exact: true }).click();
  const publishDialog = page.getByRole('dialog', { name: 'Publish viewer link' });
  await expect(publishDialog).toBeVisible();
  await publishDialog.getByRole('button', { name: 'Publish viewer link' }).click();

  await expect.poll(() => requestOrder).toEqual(['save', 'publish']);
  expect(savedTitle).toBe('Lincoln PTO Football Squares');
  // Publish carries the revision the flushed save left behind.
  expect(publishedRevision).toBe(2);

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copy link', exact: true }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(copied).pathname).toBe('/b/ABCDEFGH');
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'America/Chicago', locale: 'en-US' });
  try {
    const guest = await phone.newPage();
    await guest.clock.setFixedTime(new Date('2026-09-13T16:00:00.000Z'));
    await guest.route('**/api/**', route => route.fulfill({ status: 404, json: {} }));
    await guest.route('**/api/pools/ABCDEFGH', route => route.fulfill({ status: published ? 200 : 404, json: {
      share_code: 'ABCDEFGH', title: savedTitle, revision: 3, published_at: '2026-09-13T15:00:00.000Z',
      leftAbbr: 'DAL', leftName: 'Dallas Cowboys', topAbbr: 'WAS', topName: 'Washington Commanders',
      kickoffAt: scheduledGame.kickoffAt, gameExternalId: scheduledGame.id,
      board: fullBoard, score: null, winner_history: [], pending_milestones: [],
      payoutDescriptions: {}, is_activated: true, locked: false,
    } }));
    await guest.route('**/api/pools/ABCDEFGH/score', route => route.fulfill({ json: { score: null, winnerHistory: [] } }));
    await guest.goto(new URL(new URL(copied).pathname, baseURL).href);
    await expect(guest.getByRole('heading', { name: savedTitle, exact: true })).toBeVisible();
    await guest.getByRole('button', { name: 'Find my squares', exact: true }).click();
    await guest.getByRole('dialog', { name: 'Find my squares' }).getByRole('button', { name: 'Jamie', exact: true }).click();
    await expect(guest.getByRole('gridcell', { name: /Jamie.*coordinate row 1 column 1/i })).toBeVisible();
    await expect(guest.getByRole('link', { name: 'Manage board', exact: true })).toHaveCount(0);
  } finally {
    await phone.close();
  }
});
