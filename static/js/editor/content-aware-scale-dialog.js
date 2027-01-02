import { state } from './state.js';
import { createContentAwareScaler, renderScaleMap, MIN_SCALE, MAX_SCALE } from './content-aware-scale.js';
import { updateRangeFill } from './control-kit.js';
import { cropDocument, replaceLayerPixels } from './document-geometry.js';
import { canvasOf, cutOut, pixelLayerFor, visibleBounds } from './layer-window.js';
import { selectionMaskForLayer } from './selection-mask.js';

/**
 * Edit ▸ Content-Aware Scale… Makes a layer narrower, wider, lower or taller
 * while the plain parts of the picture give way. Masks of the layer follow.
 */

const PREVIEW_SIDE = 480;
const SIZES = ['width', 'height'];

function throughMap(source, map, width, height) {
  const canvas = canvasOf(width, height);
  const ctx = canvas.getContext('2d');
  const out = ctx.createImageData(width, height);
  const pixels = source.getContext('2d').getImageData(0, 0, source.width, source.height).data;
  renderScaleMap(pixels, source.width, source.height, map, out.data, width, height);
  ctx.putImageData(out, 0, 0);
  return canvas;
}

export function createContentAwareScaleDialog({ getLayer, rasterize, saveState, composite, renderLayerPanel, fitZoom }) {
  let close = null;

  const build = () => {
    const root = document.createElement('div');
    root.className = 'ge-liquify ge-cas';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Content-Aware Scale');
    const field = (name, label) => `
      <div class="ge-cas-field">
        <label for="ge-cas-${name}">${label}</label>
        <span><input type="number" id="ge-cas-${name}" min="${MIN_SCALE * 100}" max="${MAX_SCALE * 100}" step="1" value="100" /> %</span>
        <input type="range" id="ge-cas-${name}-range" aria-label="${label}" min="${MIN_SCALE * 100}" max="${MAX_SCALE * 100}" step="1" value="100" />
      </div>`;
    root.innerHTML = `
      <div class="ge-liquify-shell" tabindex="-1">
        <header class="ge-liquify-head">
          <span class="ge-liquify-title">Content-Aware Scale</span>
          <span class="ge-liquify-spacer"></span>
          <button type="button" class="ge-btn ge-btn-sm" id="ge-cas-cancel" data-window-cancel>Cancel</button>
          <button type="button" class="ge-btn ge-btn-sm ge-btn-primary" id="ge-cas-apply">OK</button>
        </header>
        <div class="ge-liquify-body">
          <div class="ge-liquify-stage"><canvas class="ge-cas-canvas" id="ge-cas-canvas"></canvas></div>
          <aside class="ge-liquify-panel">
            ${field('width', 'Width')}
            ${field('height', 'Height')}
            <output class="ge-cas-size" id="ge-cas-size"></output>
            <label class="ge-liquify-check" id="ge-cas-keep-row"><input type="checkbox" id="ge-cas-keep" checked /> Keep the selected area as it is</label>
            <label class="ge-liquify-check"><input type="checkbox" id="ge-cas-canvas-too" /> Fit the canvas to the result</label>
            <p class="ge-liquify-hint" id="ge-cas-hint"></p>
          </aside>
        </div>
      </div>`;
    return root;
  };

  const open = () => {
    const target = pixelLayerFor('scale', getLayer, rasterize);
    if (!target) return false;
    const { layer, bounds, offset } = target;
    close?.();

    const shrink = Math.min(1, PREVIEW_SIDE / Math.max(bounds.width, bounds.height));
    const smallWidth = Math.max(2, Math.round(bounds.width * shrink));
    const smallHeight = Math.max(2, Math.round(bounds.height * shrink));
    const small = cutOut(layer.canvas, bounds.x, bounds.y, bounds.width, bounds.height, smallWidth, smallHeight);
    const smallPixels = small.getContext('2d').getImageData(0, 0, smallWidth, smallHeight).data;
    let keep = null;
    if (state.wandMask) {
      const mask = selectionMaskForLayer(state.wandMask, state.wandMaskSpace, offset, layer.canvas.width, layer.canvas.height);
      const cut = cutOut(mask, bounds.x, bounds.y, bounds.width, bounds.height, smallWidth, smallHeight);
      const data = cut.getContext('2d').getImageData(0, 0, smallWidth, smallHeight).data;
      keep = Uint8Array.from({ length: smallWidth * smallHeight }, (_, i) => (data[i * 4 + 3] > 127 ? 1 : 0));
      if (!keep.includes(1)) keep = null;
    }

    const root = build();
    const find = (id) => root.querySelector(`#ge-cas-${id}`);
    (state.container || document.body).appendChild(root);
    const canvas = find('canvas');
    const scale = { width: 1, height: 1 };
    const scalers = new Map();
    let frame = 0;

    const pictures = state.layers.filter((item) => item.canvas && item.kind !== 'adjustment' && visibleBounds(item.canvas));
    find('canvas-too').checked = pictures.length === 1
      && bounds.width >= state.imgWidth && bounds.height >= state.imgHeight;
    find('keep-row').hidden = !keep;
    find('hint').textContent = keep
      ? 'Plain areas give way first. The selected area keeps its shape for as long as there is room around it.'
      : 'Plain areas give way first. To keep a person or an object as it is, select it before you open this.';

    const currentMap = () => {
      const kept = !!keep && find('keep').checked;
      if (!scalers.has(kept)) {
        scalers.set(kept, createContentAwareScaler(smallPixels, smallWidth, smallHeight, kept ? keep : null));
      }
      return scalers.get(kept)(scale.width, scale.height);
    };
    const resultSize = () => ({
      width: Math.max(1, Math.round(bounds.width * scale.width)),
      height: Math.max(1, Math.round(bounds.height * scale.height)),
    });
    const draw = () => {
      frame = 0;
      const map = currentMap();
      const picture = throughMap(small, map, map.width, map.height);
      canvas.width = map.width;
      canvas.height = map.height;
      canvas.getContext('2d').drawImage(picture, 0, 0);
      const size = resultSize();
      find('size').textContent = `${size.width} × ${size.height} px`;
    };
    const redraw = () => { if (!frame) frame = requestAnimationFrame(draw); };

    for (const name of SIZES) {
      const number = find(name);
      const range = find(`${name}-range`);
      const set = (raw, other) => {
        const value = Math.max(MIN_SCALE * 100, Math.min(MAX_SCALE * 100, Number(raw) || 100));
        scale[name] = value / 100;
        other.value = String(value);
        updateRangeFill(range);
        redraw();
      };
      range.addEventListener('input', () => set(range.value, number));
      number.addEventListener('input', () => set(number.value, range));
      number.addEventListener('change', () => { number.value = String(Math.round(scale[name] * 100)); });
    }
    find('keep').addEventListener('change', redraw);

    const apply = () => {
      const size = resultSize();
      if (size.width !== bounds.width || size.height !== bounds.height) {
        const map = currentMap();
        saveState('Content-aware scale');
        const place = {
          x: bounds.x + Math.round((bounds.width - size.width) / 2),
          y: bounds.y + Math.round((bounds.height - size.height) / 2),
        };
        replaceLayerPixels(state, layer, place, (source, shift) => throughMap(
          cutOut(source, bounds.x - shift.x, bounds.y - shift.y, bounds.width, bounds.height),
          map, size.width, size.height,
        ));
        if (find('canvas-too').checked) {
          cropDocument(state, { x: offset.x + place.x, y: offset.y + place.y, w: size.width, h: size.height });
          fitZoom();
        }
        composite();
        renderLayerPanel();
      }
      close();
    };

    const onKeyDown = (event) => {
      // The shortcuts of the editor must not act on the picture behind the window.
      event.stopPropagation();
      if (event.key === 'Enter' && !event.target.closest('button')) { event.preventDefault(); apply(); }
    };
    root.addEventListener('keydown', onKeyDown);
    find('cancel').addEventListener('click', () => close());
    find('apply').addEventListener('click', apply);
    close = () => {
      if (frame) cancelAnimationFrame(frame);
      root.remove();
      close = null;
    };
    draw();
    root.querySelector('.ge-liquify-shell').focus();
    return true;
  };

  return { open };
}
