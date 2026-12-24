import { test, expect } from '@playwright/test';
import { boardId, installOrganizerBoard } from './helpers/organizerMocks';

for (const width of [390, 1280]) {
  test(`organizer header and keyboard grid at ${width}px`, async ({page}, info) => {
    await page.setViewportSize({width,height:844});
    await page.route('https://**/*', route=>route.fulfill({json:[]}));
    await installOrganizerBoard(page);
    await page.goto('/boards/'+boardId);
    await expect(page.getByRole('link',{name:'My boards',exact:true})).toBeVisible();
    await expect(page.getByLabel('Board name')).toHaveValue('Parkside browser board');
    const grid = page.getByRole('grid',{name:'Board squares'});
    const square = (n:number)=>grid.locator(`button[data-cell-index="${n-1}"]`);
    await expect(grid.locator('button[data-cell-index][tabindex="0"]')).toHaveCount(1);
    await square(1).focus();
    await page.keyboard.press('ArrowRight');
    await expect(square(2)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(square(12)).toBeFocused();
    await page.keyboard.press('Home');
    await expect(square(11)).toBeFocused();
    await page.getByRole('button',{name:'Select squares',exact:true}).click();
    await grid.getByRole('button',{name:'Select row 1',exact:true}).click();
    await expect(grid.locator('button[data-cell-index][aria-pressed="true"]')).toHaveCount(10);
    await expect(page.getByRole('group',{name:'Assign selected squares'})).toBeVisible();
    await page.getByRole('group',{name:'Assign selected squares'}).getByRole('button',{name:'Exit selection',exact:true}).click();
    await expect(grid.locator('button[data-cell-index][aria-pressed="true"]')).toHaveCount(0);
    await expect(page.getByRole('group',{name:'Assign selected squares'})).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({path:info.outputPath(`organizer-${width}.png`),fullPage:true});
  });
}
