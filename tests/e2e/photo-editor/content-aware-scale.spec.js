const { test, expect } = require('@playwright/test');
const { openBlankEditor } = require('./helpers');

// A plain backdrop with a striped disc: the disc is what has to keep its shape.
async function paintScene(page, { mask = false, select = false } = {}) {
  await page.evaluate(async ({ withMask, withSelection }) => {
    const { state } = await import('/static/js/editor/state.js');
    state.layers.splice(0, state.layers.length - 1);
    const layer = state.layers[0];
    state.activeLayerId = layer.id;
    layer.canvas.width = state.imgWidth;
    layer.canvas.height = state.imgHeight;
    state.layerOffsets.set(layer.id, { x: 0, y: 0 });
    const { ctx } = layer;
    ctx.fillStyle = '#c8d7e6';
    ctx.fillRect(0, 0, 640, 480);
    ctx.save();
    ctx.beginPath();
    ctx.arc(420, 240, 80, 0, Math.PI * 2);
    ctx.clip();
    for (let x = 336; x < 500; x += 8) {
      ctx.fillStyle = (x / 8) % 2 ? '#102030' : '#b03020';
      ctx.fillRect(x, 160, 8, 160);
    }
    ctx.restore();
    const disc = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 480;
      const discCtx = canvas.getContext('2d');
      discCtx.arc(420, 240, 84, 0, Math.PI * 2);
      discCtx.fill();
      return { canvas, ctx: discCtx };
    };
    if (withMask) {
      layer.masks = [{ id: 'mask-1', name: 'Mask', mode: 'layer', space: 'layer', linked: true, visible: true, density: 1, feather: 0, offset: { x: 0, y: 0 }, ...disc() }];
    }
    if (withSelection) {
      state.wandMask = disc().canvas;
      state.wandMaskSpace = 'document';
    }
  }, { withMask: mask, withSelection: select });
}

const measure = page => page.evaluate(async () => {
  const { state } = await import('/static/js/editor/state.js');
  const layer = state.layers[0];
  const bounds = (canvas, inside) => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let left = canvas.width, top = canvas.height, right = -1, bottom = -1;
    for (let y = 0; y < canvas.height; y += 1) {
      for (let x = 0; x < canvas.width; x += 1) {
        if (!inside(data, (y * canvas.width + x) * 4)) continue;
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
    }
    return { x: left, width: right - left + 1, height: bottom - top + 1 };
  };
  return {
    document: [state.imgWidth, state.imgHeight],
    layer: [layer.canvas.width, layer.canvas.height],
    offset: { ...state.layerOffsets.get(layer.id) },
    disc: bounds(layer.canvas, (data, i) => data[i + 1] < 120),
    mask: layer.masks?.[0] ? bounds(layer.masks[0].canvas, (data, i) => data[i + 3] > 127) : null,
  };
});

async function openDialog(page) {
  await page.locator('#ge-edit-menu-btn').click();
  await page.locator('[data-edit-action="content-aware-scale"]').click();
  await expect(page.getByRole('dialog', { name: 'Content-Aware Scale' })).toBeVisible();
}

test('content-aware scale narrows the picture and keeps the subject', async ({ page }) => {
  await openBlankEditor(page, { width: 640, height: 480 }, 'Content-aware scale');
  await paintScene(page, { mask: true });
  const before = await measure(page);
  await openDialog(page);
  await expect(page.locator('#ge-cas-canvas-too')).toBeChecked();
  await expect(page.locator('#ge-cas-keep-row')).toBeHidden();
  await page.locator('#ge-cas-width').fill('60');
  await expect(page.locator('#ge-cas-size')).toHaveText('384 × 480 px');
  await page.locator('#ge-cas-apply').click();
  await expect(page.locator('.ge-cas')).toHaveCount(0);

  const after = await measure(page);
  expect(after.document).toEqual([384, 480]);
  expect(Math.abs(after.disc.width - before.disc.width)).toBeLessThanOrEqual(4);
  expect(Math.abs(after.disc.height - before.disc.height)).toBeLessThanOrEqual(2);
  expect(Math.abs(after.mask.x - after.disc.x)).toBeLessThanOrEqual(8);
  expect(Math.abs(after.mask.width - after.disc.width)).toBeLessThanOrEqual(14);

  await page.locator('#ge-undo').click();
  await expect.poll(async () => (await measure(page)).document).toEqual([640, 480]);
  expect(await measure(page)).toEqual(before);
});

test('a selected area keeps its shape and the canvas can stay', async ({ page }) => {
  await openBlankEditor(page, { width: 640, height: 480 }, 'Content-aware scale selection');
  await paintScene(page, { select: true });
  const before = await measure(page);
  await openDialog(page);
  await expect(page.locator('#ge-cas-keep')).toBeChecked();
  await page.locator('#ge-cas-canvas-too').uncheck();
  await page.locator('#ge-cas-width').fill('130');
  await page.locator('#ge-cas-height').fill('70');
  await page.locator('#ge-cas-height').press('Enter');

  const after = await measure(page);
  expect(after.document).toEqual([640, 480]);
  expect(after.layer).toEqual([832, 336]);
  expect(after.offset).toEqual({ x: -96, y: 72 });
  expect(Math.abs(after.disc.width - before.disc.width)).toBeLessThanOrEqual(4);
  expect(Math.abs(after.disc.height - before.disc.height)).toBeLessThanOrEqual(4);
});

test('cancelling leaves the picture alone and the window fits a phone', async ({ page }) => {
  await openBlankEditor(page, { width: 640, height: 480 }, 'Content-aware scale phone');
  await paintScene(page);
  const before = await measure(page);
  await openDialog(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.keyboard.press('b');
  expect(await page.evaluate(async () => (await import('/static/js/editor/state.js')).state.tool)).toBe('move');
  await page.locator('#ge-cas-width').fill('50');
  for (const id of ['#ge-cas-canvas', '#ge-cas-apply', '#ge-cas-height-range', '#ge-cas-canvas-too']) {
    const box = await page.locator(id).boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('.ge-cas')).toHaveCount(0);
  expect(await measure(page)).toEqual(before);

  await page.evaluate(() => document.querySelector('[data-filter-action="liquify"]').click());
  await expect(page.locator('.ge-liquify-tool').first()).toBeVisible();
  await expect(page.locator('#ge-liquify-density')).toHaveValue('50');
  for (const id of ['#ge-liquify-canvas', '.ge-liquify-panel', '#ge-liquify-apply']) {
    const box = await page.locator(id).boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('.ge-liquify')).toBeHidden();
});
