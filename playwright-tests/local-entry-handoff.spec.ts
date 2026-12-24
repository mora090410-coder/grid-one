import { expect, test } from '@playwright/test';
for (const width of [390, 1280]) {
  test(`homepage to ready demo to personal preview at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('**/api/events', route => route.fulfill({status:204}));
    await page.goto('/');
    const apiBoardRequests: string[] = [];
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith('/api/pools/')) apiBoardRequests.push(path);
    });
    await page.evaluate(() => {
      const captured = document.createElement('meta');
      captured.name = 'first-demo-heading';
      document.head.append(captured);
      const observe = new MutationObserver(() => {
        const heading = document.querySelector('.demo-stage h1')?.textContent?.trim();
        if (heading) {
          captured.content = heading;
          observe.disconnect();
        }
      });
      observe.observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await page.getByRole('link', { name: 'Try the demo' }).first().click();
    await expect(page).toHaveURL(/\/demo$/);
    await expect(page.getByRole('heading', { name: 'Sunday Football Board' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Sample board — not a live game', { exact: true })).toBeVisible();
    await expect(page.locator('meta[name="first-demo-heading"]')).toHaveAttribute('content', 'Sunday Football Board');
    expect(apiBoardRequests).toEqual([]);
    await page.getByRole('button', { name: 'Create your own board' }).click();
    await expect(page).toHaveURL(/\/create$/);
    await expect(page.getByRole('region', { name: 'Board preview' })).toBeVisible({ timeout: 15_000 });
    await page.goto('/login');
    await expect(page.getByLabel(/email/i).first()).toBeVisible();
  });
}
