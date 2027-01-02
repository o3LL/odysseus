import { state } from './state.js';
import { replaceLayerPixels } from './document-geometry.js';
import { canvasOf, cutOut, pixelLayerFor } from './layer-window.js';
import {
  createPuppetMesh, nearestPoint, puppetBounds, relaxPuppetMesh, renderPuppet, resetPuppetMesh,
} from './puppet-warp.js';

/**
 * Edit ▸ Puppet Warp… Pins hold or move points of a layer and the rest bends
 * along. Masks of the layer follow.
 */

const PREVIEW_SIDE = 480;
const CELLS = 30;
// Free space around the picture, as a part of its longer side.
const MARGIN = 0.22;

const pixelsOf = (canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;

function bend(mesh, source, scale, area) {
  const canvas = canvasOf(area.width, area.height);
  const ctx = canvas.getContext('2d');
  const out = ctx.createImageData(area.width, area.height);
  renderPuppet(mesh, pixelsOf(source), source.width, source.height, scale, out.data, area.width, area.height, area.x, area.y);
  ctx.putImageData(out, 0, 0);
  return canvas;
}

export function createPuppetWarpDialog({ getLayer, rasterize, saveState, composite, renderLayerPanel }) {
  let close = null;

  const build = () => {
    const root = document.createElement('div');
    root.className = 'ge-liquify ge-puppet';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Puppet Warp');
    root.innerHTML = `
      <div class="ge-liquify-shell" tabindex="-1">
        <header class="ge-liquify-head">
          <span class="ge-liquify-title">Puppet Warp</span>
          <span class="ge-liquify-spacer"></span>
          <button type="button" class="ge-btn ge-btn-sm" id="ge-puppet-cancel" data-window-cancel>Cancel</button>
          <button type="button" class="ge-btn ge-btn-sm ge-btn-primary" id="ge-puppet-apply">OK</button>
        </header>
        <div class="ge-liquify-body">
          <div class="ge-liquify-stage"><canvas class="ge-puppet-canvas" id="ge-puppet-canvas"></canvas></div>
          <aside class="ge-liquify-panel">
            <p class="ge-liquify-hint">Click the picture to place pins. Put some where it should stay, then drag another one to bend it.</p>
            <label class="ge-liquify-check"><input type="checkbox" id="ge-puppet-mesh" /> Show mesh</label>
            <button type="button" class="ge-btn ge-btn-sm" id="ge-puppet-remove" disabled title="Remove the selected pin (Delete)">Remove pin</button>
            <button type="button" class="ge-btn ge-btn-sm" id="ge-puppet-reset" disabled>Start over</button>
          </aside>
        </div>
      </div>`;
    return root;
  };

  const open = () => {
    const target = pixelLayerFor('warp', getLayer, rasterize);
    if (!target) return false;
    const { layer, bounds } = target;
    close?.();

    const longest = Math.max(bounds.width, bounds.height);
    const scale = Math.min(1, PREVIEW_SIDE / longest);
    const small = cutOut(layer.canvas, bounds.x, bounds.y, bounds.width, bounds.height,
      Math.max(1, Math.round(bounds.width * scale)), Math.max(1, Math.round(bounds.height * scale)));
    const alpha = pixelsOf(small);
    const mesh = createPuppetMesh((x, y) => alpha[(y * small.width + x) * 4 + 3] > 0, small.width, small.height,
      Math.max(2, Math.max(small.width, small.height) / CELLS));

    const root = build();
    const find = (id) => root.querySelector(`#ge-puppet-${id}`);
    (state.container || document.body).appendChild(root);
    const canvas = find('canvas');
    const margin = Math.round(Math.max(small.width, small.height) * MARGIN);
    const view = { x: -margin, y: -margin, width: small.width + margin * 2, height: small.height + margin * 2 };
    // Twice the size keeps the pins sharp.
    canvas.width = view.width * 2;
    canvas.height = view.height * 2;
    const ctx = canvas.getContext('2d');
    let selected = -1;
    let dragging = null;
    let frame = 0;

    const draw = () => {
      const picture = bend(mesh, small, 1, view);
      const pixelSize = canvas.width / (canvas.getBoundingClientRect().width || view.width);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const place = (i) => [(mesh.points[i * 2] - view.x) * 2, (mesh.points[i * 2 + 1] - view.y) * 2];
      if (find('mesh').checked) {
        ctx.beginPath();
        for (let t = 0; t < mesh.triangles.length; t += 3) {
          ctx.moveTo(...place(mesh.triangles[t]));
          ctx.lineTo(...place(mesh.triangles[t + 1]));
          ctx.lineTo(...place(mesh.triangles[t + 2]));
          ctx.closePath();
        }
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.lineWidth = pixelSize;
        ctx.stroke();
      }
      for (const i of mesh.pins.keys()) {
        ctx.beginPath();
        ctx.arc(...place(i), 6 * pixelSize, 0, Math.PI * 2);
        ctx.fillStyle = i === selected ? '#ffffff' : '#ffd24a';
        ctx.strokeStyle = '#14181d';
        ctx.lineWidth = 2 * pixelSize;
        ctx.fill();
        ctx.stroke();
      }
      find('remove').disabled = selected < 0;
      find('reset').disabled = !mesh.pins.size;
    };
    const step = () => {
      const rested = relaxPuppetMesh(mesh, 4);
      draw();
      frame = rested ? 0 : requestAnimationFrame(step);
    };
    const redraw = () => { if (!frame) frame = requestAnimationFrame(step); };

    const toMesh = (event) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: (event.clientX - rect.left) / rect.width * view.width + view.x,
        y: (event.clientY - rect.top) / rect.height * view.height + view.y,
        unit: view.width / rect.width,
      };
    };
    const pinAt = (point, reach) => {
      let best = -1;
      let distance = reach * point.unit;
      for (const i of mesh.pins.keys()) {
        const d = Math.hypot(mesh.points[i * 2] - point.x, mesh.points[i * 2 + 1] - point.y);
        if (d < distance) { distance = d; best = i; }
      }
      return best;
    };
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button) return;
      event.preventDefault();
      root.querySelector('.ge-liquify-shell').focus();
      const point = toMesh(event);
      let pin = pinAt(point, event.pointerType === 'touch' ? 22 : 12);
      if (pin < 0) {
        pin = nearestPoint(mesh, point.x, point.y, mesh.step * 1.5);
        if (pin >= 0) mesh.pins.set(pin, { x: mesh.points[pin * 2], y: mesh.points[pin * 2 + 1] });
      }
      selected = pin;
      if (pin >= 0) {
        canvas.setPointerCapture?.(event.pointerId);
        const at = mesh.pins.get(pin);
        dragging = { x: at.x - point.x, y: at.y - point.y };
      }
      redraw();
    });
    canvas.addEventListener('pointermove', (event) => {
      const point = toMesh(event);
      if (!dragging) {
        canvas.style.cursor = pinAt(point, 12) >= 0 ? 'grab' : '';
        return;
      }
      mesh.pins.set(selected, {
        x: Math.max(view.x, Math.min(view.x + view.width, point.x + dragging.x)),
        y: Math.max(view.y, Math.min(view.y + view.height, point.y + dragging.y)),
      });
      redraw();
    });
    for (const name of ['pointerup', 'pointercancel']) canvas.addEventListener(name, () => { dragging = null; });

    const removePin = () => {
      if (selected < 0) return;
      mesh.pins.delete(selected);
      selected = -1;
      dragging = null;
      if (!mesh.pins.size) resetPuppetMesh(mesh);
      redraw();
    };
    const apply = () => {
      for (let i = 0; i < 100 && !relaxPuppetMesh(mesh); i += 1);
      if (mesh.points.some((value, i) => Math.abs(value - mesh.rest[i]) > 0.01)) {
        const full = bounds.width / small.width;
        const area = puppetBounds(mesh, full);
        saveState('Puppet warp');
        replaceLayerPixels(state, layer, { x: bounds.x + area.x, y: bounds.y + area.y }, (source, shift) => bend(
          mesh, cutOut(source, bounds.x - shift.x, bounds.y - shift.y, bounds.width, bounds.height), full, area,
        ));
        composite();
        renderLayerPanel();
      }
      close();
    };

    root.addEventListener('keydown', (event) => {
      // The shortcuts of the editor must not act on the picture behind the window.
      event.stopPropagation();
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); removePin(); }
      if (event.key === 'Enter' && !event.target.closest('button')) { event.preventDefault(); apply(); }
    });
    find('mesh').addEventListener('change', redraw);
    find('remove').addEventListener('click', removePin);
    find('reset').addEventListener('click', () => { selected = -1; resetPuppetMesh(mesh); redraw(); });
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
