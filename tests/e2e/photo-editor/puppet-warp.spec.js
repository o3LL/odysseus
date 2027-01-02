const { test, expect } = require('@playwright/test');
const { openBlankEditor } = require('./helpers');

// A body with an arm to the right, on a layer that is smaller than the picture.
async function paintFigure(page, { mask = false } = {}) {
  await page.evaluate(async (withMask) => {
    const { state } = await import('/static/js/editor/state.js');
    const layer = state.layers.find(item => item.id === state.activeLayerId);
    const paint = (ctx, grow = 0) => {
      ctx.fillRect(40 - grow, 20 - grow, 60 + grow * 2, 260 + grow * 2);
      ctx.fillRect(100 - grow, 60 - grow, 160 + grow * 2, 30 + grow * 2);
    };
    layer.canvas.width = 300;
    layer.canvas.height = 300;
    layer.ctx.fillStyle = '#2f9e6e';
    paint(layer.ctx);
    state.layerOffsets.set(layer.id, { x: 120, y: 90 });
    if (!withMask) return;
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 300;
    const ctx = canvas.getContext('2d');
    paint(ctx, 3);
    layer.masks = [{ id: 'mask-1', name: 'Mask', mode: 'layer', space: 'layer', linked: true, visible: true, density: 1, feather: 0, offset: { x: 0, y: 0 }, canvas, ctx }];
  }, mask);
}

// What the layer shows at points of the document.
const look = (page, points) => page.evaluate(async (list) => {
  const { state } = await import('/static/js/editor/state.js');
  const layer = state.layers.find(item => item.id === state.activeLayerId);
  const offset = state.layerOffsets.get(layer.id);
  const at = (canvas, [x, y]) => canvas.getContext('2d').getImageData(x - offset.x, y - offset.y, 1, 1).data[3] > 127;
  return {
    size: [layer.canvas.width, layer.canvas.height],
    offset: { ...offset },
    shown: list.map(point => at(layer.canvas, point)),
    mask: layer.masks?.[0] ? list.map(point => at(layer.masks[0].canvas, point)) : null,
  };
}, points);

async function openDialog(page) {
  await page.evaluate(() => document.querySelector('[data-edit-action="puppet-warp"]').click());
  await expect(page.getByRole('dialog', { name: 'Puppet Warp' })).toBeVisible();
}

// Points are in pixels of the figure, which starts at 40, 20 and is 220 x 260.
async function spot(page, x, y) {
  const box = await page.locator('#ge-puppet-canvas').boundingBox();
  const margin = Math.round(260 * 0.22);
  const unit = box.width / (220 + margin * 2);
  return { x: box.x + (x - 40 + margin) * unit, y: box.y + (y - 20 + margin) * unit };
}

const ARM = [350, 165];
const LOWERED_ARM = [330, 250];
const BODY = [190, 330];

test('puppet warp bends an arm, keeps the body and takes the mask along', async ({ page }) => {
  await openBlankEditor(page, { width: 640, height: 480 }, 'Puppet warp');
  await paintFigure(page, { mask: true });
  const points = [ARM, LOWERED_ARM, BODY];
  const before = await look(page, points);
  expect(before.shown).toEqual([true, false, true]);

  await openDialog(page);
  for (const [x, y] of [[70, 30], [70, 270], [70, 75]]) {
    const pin = await spot(page, x, y);
    await page.mouse.click(pin.x, pin.y);
  }
  const hand = await spot(page, 252, 75);
  const lower = await spot(page, 215, 170);
  await page.mouse.move(hand.x, hand.y);
  await page.mouse.down();
  await page.mouse.move(lower.x, lower.y, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  await page.locator('#ge-puppet-apply').click();
  await expect(page.locator('.ge-puppet')).toHaveCount(0);

  const after = await look(page, points);
  expect(after.shown).toEqual([false, true, true]);
  expect(after.mask).toEqual(after.shown);

  await page.locator('#ge-undo').click();
  await expect.poll(() => look(page, points)).toEqual(before);
});

test('pins can be removed, and without a drag nothing changes', async ({ page }) => {
  await openBlankEditor(page, { width: 640, height: 480 }, 'Puppet warp pins');
  await paintFigure(page);
  const before = await look(page, [ARM, BODY]);
  await openDialog(page);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const id of ['#ge-puppet-canvas', '#ge-puppet-apply', '#ge-puppet-reset']) {
    // The page is still taking on the size of the phone.
    await expect.poll(async () => {
      const box = await page.locator(id).boundingBox();
      return box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844;
    }, { message: `${id} fits the screen` }).toBe(true);
  }
  await expect(page.locator('#ge-puppet-remove')).toBeDisabled();
  const empty = await spot(page, 200, 220);
  await page.mouse.click(empty.x, empty.y);
  await expect(page.locator('#ge-puppet-reset')).toBeDisabled();
  const pin = await spot(page, 70, 150);
  await page.mouse.click(pin.x, pin.y);
  await expect(page.locator('#ge-puppet-remove')).toBeEnabled();
  await page.keyboard.press('Delete');
  await expect(page.locator('#ge-puppet-reset')).toBeDisabled();
  await page.mouse.click(pin.x, pin.y);
  await page.locator('#ge-puppet-apply').click();
  expect(await look(page, [ARM, BODY])).toEqual(before);
  await openDialog(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.ge-puppet')).toHaveCount(0);
});
