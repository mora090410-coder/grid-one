import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { boardId, ownerId, scheduledGame, installOrganizerSession, installOrganizerSupport } from './helpers/organizerMocks';

async function expectAccessibleFit(page: Page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const a11y = await new AxeBuilder({ page }).analyze();
  expect(a11y.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
}

for (const width of [390, 1440]) {
  test(`publishes with an exhausted historical allowance and never calls checkout at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await installOrganizerSession(page);
    await installOrganizerSupport(page);
    const billingRequests: string[] = [];
    await page.route('**/api/billing/status*', route => {
      billingRequests.push('billing');
      return route.fulfill({ json: { tier: 'free', used: 1, allowance: 1, remaining: 0 } });
    });
    await page.route('**/api/stripe/**', route => {
      billingRequests.push('checkout');
      return route.fulfill({ status: 410, json: { code: 'CHECKOUT_RETIRED' } });
    });
    const digits = Array.from({ length: 10 }, (_, i) => i);
    await page.route(`**/api/pools/${boardId}`, route => route.fulfill({ json: {
      id: boardId, owner_id: ownerId, share_code: 'FREE2345', title: 'Ravens Football Squares', revision: 1,
      gameExternalId: scheduledGame.id, kickoffAt: scheduledGame.kickoffAt,
      leftAbbr: 'DAL', leftName: 'Dallas Cowboys', topAbbr: 'WAS', topName: 'Washington Commanders',
      board: { leftAxis: digits, topAxis: digits, squares: Array.from({ length: 100 }, () => ['Jamie']), isDynamic: false },
      is_activated: false, locked: false, is_shared: false, published_at: null, winner_history: [], pending_milestones: [], notification_delivery_issues: [],
    } }));
    let publishCalls = 0;
    await page.route(`**/api/pools/${boardId}/publish`, route => {
      expect(route.request().method()).toBe('POST');
      expect(route.request().postDataJSON()).toEqual({ revision: 1 });
      publishCalls++;
      return route.fulfill({ json: { published: true, shareCode: 'FREE2345', viewerUrl: '/b/FREE2345', revision: 2 } });
    });
    await page.goto(`/boards/${boardId}`);
    await page.getByRole('button', { name: 'Next: Preview and publish' }).click();
    await page.getByRole('dialog', { name: 'Private preview — sharing is off' }).getByRole('button', { name: 'Review and publish', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Publish viewer link' });
    await expect(sheet).toBeVisible();
    await expect(sheet).not.toContainText(/allowance|season plans|checkout/i);
    // Preserve the desktop and phone contrast checks even during a change to
    // the next-step label: readable text must not fade through low contrast.
    const nextLabel = page.locator('.g1-next-label');
    await expect(nextLabel).toHaveCSS('opacity', '1');
    await expect(nextLabel).toHaveCSS('transition-duration', '0s');
    await sheet.getByRole('button', { name: 'Publish viewer link' }).click();
    await expect(page.getByRole('heading', { name: 'Published', exact: true })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Public board QR code' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy link' }).last()).toBeVisible();
    expect(publishCalls).toBe(1);
    expect(billingRequests).toEqual([]);
    await expectAccessibleFit(page);
    await info.attach('free-publish', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });

  test(`historical checkout link returns the signed-in organizer to Your boards at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await installOrganizerSession(page);
    await installOrganizerSupport(page);
    await page.route('**/rest/v1/contests*', route => route.fulfill({ json: [] }));
    const commercialRequests: string[] = [];
    await page.route(/\/api\/(billing|stripe)\//, route => {
      commercialRequests.push(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 410, json: { code: 'CHECKOUT_RETIRED' } });
    });
    await page.goto('/paid?order=44444444-4444-4444-8444-444444444444');
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('main', { name: 'Your boards' }).getByRole('heading', { name: 'Your boards' })).toBeVisible();
    await expect(page.getByText('No boards yet.')).toBeVisible();
    await expect(page.getByRole('main')).not.toContainText(/payment receipt|plan ready|checkout/i);
    expect(commercialRequests).toEqual([]);
    await expectAccessibleFit(page);
    await info.attach('historical-checkout-redirect', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });
}

test('retired checkout sends a signed-out visitor to sign-in without commercial calls', async ({ page }) => {
  const commercialRequests: string[] = [];
  await page.route(/\/api\/(billing|stripe)\//, route => {
    commercialRequests.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 410, json: { code: 'CHECKOUT_RETIRED' } });
  });
  await page.goto('/paid?order=44444444-4444-4444-8444-444444444444');
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await expect(page.getByLabel('Email Address')).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText(/payment receipt|plan ready|checkout/i);
  expect(commercialRequests).toEqual([]);
});
