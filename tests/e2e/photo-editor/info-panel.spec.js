const { test, expect } = require('@playwright/test');
const { openBlankEditor } = require('./helpers');

test('the Info panel reads the color under the pointer, and only while it is shown', async ({ page }) => {
  await openBlankEditor(page, { width: 640, height: 480 }, 'Info panel');
  await page.evaluate(async () => {
    const { state } = await import('/static/js/editor/state.js');
    window.__reads = 0;
    const read = state.mainCtx.getImageData.bind(state.mainCtx);
    state.mainCtx.getImageData = (...args) => { window.__reads += 1; return read(...args); };
    state.mainCtx.fillStyle = '#3366cc';
    state.mainCtx.fillRect(0, 0, 320, 480);
    state.mainCtx.fillStyle = '#cc6633';
    state.mainCtx.fillRect(320, 0, 320, 480);
  });
  const box = await page.locator('.ge-main-canvas').boundingBox();
  const moveTo = part => page.mouse.move(box.x + box.width * part, box.y + box.height / 2, { steps: 5 });
  const info = page.locator('.ge-info-hex');

  await expect(info).toBeHidden();
  await moveTo(0.3);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.__reads)).toBe(0);

  await page.evaluate(() => document.querySelector('.ge-dock-tab[data-panel="info"]').click());
  await expect(info).toBeVisible();
  await moveTo(0.25);
  await expect(info).toHaveText('#3366CC');
  await moveTo(0.75);
  await expect(info).toHaveText('#CC6633');
});
