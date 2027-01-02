const { test, expect } = require('@playwright/test');
const { openBlankEditor } = require('./helpers');

const tool = (page, id) => page.evaluate(async (toolId) => {
  const { state } = await import('/static/js/editor/state.js');
  document.querySelector(`.ge-tool-btn[data-tool="${toolId}"], [data-tool-option="${toolId}"]`).click();
  return state.tool;
}, id);

const pixels = (page, points) => page.evaluate(async (list) => {
  const { state } = await import('/static/js/editor/state.js');
  const layer = state.layers.find(item => item.id === state.activeLayerId);
  return list.map(([x, y]) => [...layer.ctx.getImageData(x, y, 1, 1).data]);
}, points);

// Overlapping dabs round a little differently from one machine to another.
function expectColor(got, color) {
  color.forEach((value, i) => expect(Math.abs(got[i] - value), `${got} is ${color}`).toBeLessThanOrEqual(2));
}

async function drag(page, from, to) {
  const box = await page.locator('.ge-main-canvas').boundingBox();
  const at = ([x, y]) => [box.x + x * box.width / 640, box.y + y * box.height / 480];
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at(to), { steps: 16 });
  await page.mouse.up();
}

async function setUp(page, name) {
  await openBlankEditor(page, { width: 640, height: 480 }, name);
  await page.evaluate(async () => {
    const { state } = await import('/static/js/editor/state.js');
    const layer = state.layers.find(item => item.id === state.activeLayerId);
    layer.ctx.fillStyle = '#4a90d9';
    layer.ctx.fillRect(0, 0, 640, 480);
    layer.ctx.fillStyle = '#c0392b';
    layer.ctx.fillRect(200, 200, 240, 200);
    state.brushSize = 80;
    state.pressureSize = false;
    state.pressureOpacity = false;
    state.pressureFlow = false;
  });
}

test('the background eraser clears the sky and keeps the red shape beside it', async ({ page }) => {
  await setUp(page, 'Background eraser');
  expect(await tool(page, 'backgrounderaser')).toBe('backgrounderaser');
  await expect(page.locator('#ge-background-sampling-row')).not.toHaveAttribute('hidden', '');
  // The brush reaches 20 pixels into the shape.
  await drag(page, [150, 180], [480, 180]);
  const [sky, shape, far] = await pixels(page, [[320, 180], [320, 210], [320, 60]]);
  expect(sky[3]).toBe(0);
  expect(shape).toEqual([192, 57, 43, 255]);
  expect(far[3]).toBe(255);
  await page.locator('#ge-undo').click();
  await expect.poll(async () => (await pixels(page, [[320, 180]]))[0][3]).toBe(255);

  // Following the pointer also takes the shape once the pointer is on it.
  await drag(page, [100, 300], [320, 300]);
  expect((await pixels(page, [[300, 300]]))[0][3]).toBe(0);
  await page.locator('#ge-undo').click();
  await expect.poll(async () => (await pixels(page, [[300, 300]]))[0][3]).toBe(255);
  await page.evaluate(() => {
    const select = document.getElementById('ge-background-sampling');
    select.value = 'once';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await drag(page, [100, 300], [320, 300]);
  const [cleared, kept] = await pixels(page, [[120, 300], [300, 300]]);
  expect(cleared[3]).toBe(0);
  expect(kept).toEqual([192, 57, 43, 255]);
  await tool(page, 'bucket');
  await expect(page.locator('#ge-background-sampling-row')).toHaveAttribute('hidden', '');
});

test('the pattern stamp paints the chosen pattern and one made from a layer', async ({ page }) => {
  await setUp(page, 'Pattern stamp');
  expect(await tool(page, 'patternstamp')).toBe('patternstamp');
  await page.evaluate(() => document.querySelector('.ge-swatch[title="stripes"]').click());
  await drag(page, [100, 80], [300, 80]);
  // Stripes are 4 pixels wide and repeat every 8, in step with the document.
  const [ink, paper, nextInk, nextPaper] = await pixels(page, [[162, 80], [166, 80], [202, 80], [206, 80]]);
  for (const color of [ink, nextInk]) expectColor(color, [200, 205, 214, 255]);
  for (const color of [paper, nextPaper]) expectColor(color, [32, 36, 44, 255]);

  await page.evaluate(async () => {
    const { state } = await import('/static/js/editor/state.js');
    const mask = document.createElement('canvas');
    mask.width = 640;
    mask.height = 480;
    mask.getContext('2d').fillRect(190, 300, 20, 10);
    state.wandMask = mask;
    state.wandMaskSpace = 'document';
    document.querySelector('[data-edit-action="define-pattern"]').click();
    state.wandMask = null;
  });
  await expect(page.locator('.ge-swatch[title="yours"]')).toHaveClass(/active/);
  await drag(page, [500, 400], [600, 400]);
  const [blue, red] = await pixels(page, [[545, 400], [555, 400]]);
  expectColor(blue, [74, 144, 217, 255]);
  expectColor(red, [192, 57, 43, 255]);
});
