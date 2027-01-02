const { test, expect } = require('@playwright/test');
const { openBlankEditor } = require('./helpers');

// A version 2 file with a round brush and a tip: a bar of 20 x 4, its left half empty.
function brushFile() {
  const parts = [];
  const short = value => { const b = Buffer.alloc(2); b.writeInt16BE(value); parts.push(b); };
  const long = value => { const b = Buffer.alloc(4); b.writeInt32BE(value); parts.push(b); };
  short(2); short(2);
  short(1); long(14); long(0); short(30); short(44); short(100); short(0); short(60);
  const name = '<b>Bar</b>';
  const pixels = Buffer.concat(Array(4).fill(Buffer.concat([Buffer.alloc(10), Buffer.alloc(10, 255)])));
  short(2); long(4 + 2 + 4 + name.length * 2 + 1 + 8 + 16 + 2 + 1 + pixels.length);
  long(0); short(100);
  long(name.length); for (const char of name) short(char.charCodeAt(0));
  parts.push(Buffer.from([1]));
  short(0); short(0); short(4); short(20);
  long(0); long(0); long(4); long(20);
  short(8); parts.push(Buffer.from([0]), pixels);
  return Buffer.concat(parts);
}

const look = page => page.evaluate(async () => {
  const { state } = await import('/static/js/editor/state.js');
  return { size: state.brushSize, softness: state.brushSoftness, tip: state.brushTip && [state.brushTip.width, state.brushTip.height] };
});

async function choose(page, label) {
  await page.evaluate(text => {
    const select = document.getElementById('ge-brush-preset');
    select.value = [...select.options].find(option => option.textContent === text).value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, label);
}

test('brushes of a Photoshop file paint with their own shape and are still there later', async ({ page }) => {
  await openBlankEditor(page, { width: 640, height: 480 }, 'Import brushes');
  await page.evaluate(() => document.querySelector('.ge-tool-btn[data-tool="brush"], [data-tool-option="brush"]').click());
  const chooser = page.waitForEvent('filechooser');
  await page.evaluate(() => document.querySelector('[data-edit-action="import-brushes"]').click());
  await (await chooser).setFiles({ name: 'mine.abr', mimeType: 'application/octet-stream', buffer: brushFile() });
  await expect(page.locator('#ge-brush-preset')).toContainText('mine 1');
  expect(await look(page)).toEqual({ size: 44, softness: 120, tip: null });
  await expect(page.locator('#ge-brush-preset b')).toHaveCount(0);

  await choose(page, '<b>Bar</b>');
  await expect.poll(() => look(page)).toEqual({ size: 20, softness: 0, tip: [20, 4] });
  const box = await page.locator('.ge-main-canvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const shown = await page.evaluate(async () => {
    const { state } = await import('/static/js/editor/state.js');
    const layer = state.layers.find(item => item.id === state.activeLayerId);
    return [[325, 240], [315, 240], [325, 245]].map(([x, y]) => layer.ctx.getImageData(x, y, 1, 1).data.join());
  });
  expect(shown[0]).not.toBe(shown[1]);
  expect(shown[1]).toBe(shown[2]);

  // From the browser's storage, in a page that has never seen the file.
  const stored = await page.evaluate(async () => {
    const { loadBrushTip } = await import('/static/js/editor/brush-tips.js?again');
    const { loadBrushPresets } = await import('/static/js/editor/brush-presets.js');
    const canvas = await loadBrushTip(loadBrushPresets().find(item => item.name === '<b>Bar</b>').tip);
    return [canvas.width, canvas.height];
  });
  expect(stored).toEqual([20, 4]);
  await choose(page, 'Hard Round');
  expect((await look(page)).tip).toBeNull();
});

test('a file that holds no brushes says so', async ({ page }) => {
  await openBlankEditor(page, { width: 320, height: 240 }, 'Import nothing');
  const before = await page.locator('#ge-brush-preset option').count();
  await page.locator('#ge-brush-import').setInputFiles({ name: 'photo.abr', mimeType: 'application/octet-stream', buffer: Buffer.from('not a brush') });
  await expect(page.getByText('No brushes could be read from this file')).toBeVisible();
  await expect(page.locator('#ge-brush-preset option')).toHaveCount(before);
});
