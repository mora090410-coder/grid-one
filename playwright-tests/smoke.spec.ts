import { test, expect, type Locator } from '@playwright/test';

const expectTouchTarget = async (locator: Locator) => {
  // Sheets translate on entry; wait for their real target geometry to settle
  // rather than rejecting a transient floating-point rect such as 43.999984px.
  // Keep the exact 44px minimum instead of rounding it down or adding tolerance.
  await expect.poll(async () => {
    const box = await locator.boundingBox();
    return box ? Math.min(box.width, box.height) : 0;
  }).toBeGreaterThanOrEqual(44);
};

test('landing page leads with a cinematic sample and free publishing model', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Your team. One board. Less chasing.');
  await expect(page.getByText('Football squares for team fundraisers.', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create your free board' }).first()).toBeVisible();
  await expect(page.getByText('Free to create, share and publish', { exact: true })).toBeVisible();
});

test('demo board renders the sample game', async ({ page }) => {
  await page.goto('/demo');
  await expect(page.getByText(/Sunday Football Board/i).first()).toBeVisible();
  await expect(page.getByText('Simulated score · not a live feed')).toBeVisible();
  await expect(page.getByRole('button', { name: /Find my squares/i })).toBeVisible();
});

test('representative landing controls expose names, touch geometry, and keyboard focus', async ({ page }) => {
  // Read stable control geometry; don't include the cinematic renderer in this keyboard test.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');

  await expect(page.getByTestId('homepage-first-viewport')).toBeVisible();
  const build = page.getByRole('link', { name: 'Create your free board' }).first();
  const demo = page.getByRole('link', { name: 'Try the demo' }).first();

  await expect(build).toHaveAccessibleName('Create your free board');
  await expect(demo).toHaveAccessibleName('Try the demo');
  await expectTouchTarget(build);
  await expectTouchTarget(demo);

  const signIn = page.getByRole('link', { name: 'Sign in' }).first();
  // Programmatic focus alone does not establish keyboard focus modality.
  await page.keyboard.press('Tab');
  await signIn.focus();
  await expect(signIn.and(page.locator(':focus-visible'))).toBeFocused();
  await expect.poll(() => signIn.evaluate((element) => {
    const style = getComputedStyle(element);
    return (style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0)
      || style.boxShadow !== 'none';
  })).toBe(true);
});

test('find-squares dialog traps focus, closes with Escape, and returns focus', async ({ page }) => {
  await page.goto('/demo');

  const trigger = page.getByRole('button', { name: /Find my squares/i });
  await expect(trigger).toHaveAccessibleName(/Find my squares/i);
  await expectTouchTarget(trigger);
  await trigger.focus();
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'Find my squares' });
  const close = dialog.getByRole('button', { name: 'Close' });
  const player = dialog.getByLabel('Name used on board');
  await expect(dialog).toBeVisible();
  await expect(player).toBeFocused();
  await expect(close).toHaveAccessibleName('Close');
  await expect(player).toHaveAccessibleName('Name used on board');
  await expectTouchTarget(close);
  await expectTouchTarget(player);

  const lastBrowseName = dialog.getByTestId('browse-name-list').getByRole('button').last();
  await lastBrowseName.focus();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('create route offers an unsaved preview before authentication', async ({ page }) => {
  await page.goto('/create');
  await expect(page).toHaveURL(/\/create/);
  await expect(page.getByRole('region', {name:'Board preview'})).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save and continue' })).toBeVisible();
});
