import { readFile } from 'node:fs/promises';
import { expect, test } from './helpers/strictApiMocks';
import { compareHomepageRaster, decodeScreenshot } from './helpers/homepageRasterNoise';
import { scheduledGame } from './helpers/organizerMocks';

const clock = new Date('2026-09-13T22:00:00.000Z');
// Static CSS 3D board art still passes through Chromium's compositor.
// Pin software rasterization and generic Skia CPU paths across CI hosts.
test.use({ launchOptions: { args: [
  '--disable-gpu', '--disable-gpu-compositing', '--disable-skia-runtime-opts',
] } });
const viewportSizes = [{ width: 390, height: 844 }, { width: 1280, height: 800 }];
test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile || process.platform !== 'linux', 'Baseline is pinned to desktop Chromium on Linux at explicit viewport sizes');
test.use({ locale: 'en-US', timezoneId: 'America/Chicago', serviceWorkers: 'block' });
test.beforeEach(async ({ page, baseURL }) => {
  // Freeze Date while letting normal rendering and layout settle. No production requests.
  await page.clock.setFixedTime(clock);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === new URL(baseURL!).origin ? route.fallback() : route.abort();
  });
  await page.route('**/api/events', route => route.fulfill({ status: 204 }));
  await page.route('**/api/nfl/games?**', route => route.fulfill({ json: { games: [{ ...scheduledGame, kickoffAt: '2026-09-20T17:00:00.000Z' }] } }));
});


for (const viewport of viewportSizes) {
  const size = `${viewport.width}x${viewport.height}`;
  test.describe(size, () => {
    test.use({ viewport });
    test('homepage', async ({ page }, testInfo) => {
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1, name: 'Your team. One board. Less chasing.' })).toBeVisible();
      const hero = page.getByTestId('homepage-first-viewport');
      await expect(hero).toHaveAttribute('data-settled', 'true', { timeout: 15000 });
      await expect(hero).toHaveAttribute('data-mode', 'static');
      await expect(hero.locator('.cine-static-board')).toBeVisible();
      await expect(hero.locator('.cine-canvas')).toBeHidden();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      // CI 51496533777 recorded 16 phone / 23 desktop changed pixels at
      // most, all RGB channels within one 8-bit level and alpha unchanged.
      // Keep dimensions, alpha, large channel changes and >32 changed pixels
      // fail-closed. This is not a perceptual tolerance or a blanket mask.
      const expectedBytes = await readFile(testInfo.snapshotPath(`homepage-${size}.png`, { kind: 'screenshot' }));
      const expected = decodeScreenshot(expectedBytes);
      for (let attempt = 1; attempt <= 2; attempt++) {
        const actualBytes = await page.screenshot({
          animations: 'disabled', caret: 'hide', scale: 'css',
        });
        const result = compareHomepageRaster(expected, decodeScreenshot(actualBytes));
        if (!result.matches) {
          await testInfo.attach(`homepage-${size}-expected`, { body: expectedBytes, contentType: 'image/png' });
          await testInfo.attach(`homepage-${size}-actual-${attempt}`, { body: actualBytes, contentType: 'image/png' });
        }
        expect(result.matches, JSON.stringify(result)).toBe(true);
        testInfo.annotations.push({ type: 'homepage-raster', description: JSON.stringify(result) });
      }
    });
  });
}
