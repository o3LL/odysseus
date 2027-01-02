import { state } from './state.js';
import { isLayerPixelLocked } from './layer-groups.js';
import { showToast } from '../ui.js?v=20261231release104';

/** What the editor windows that work on the pixels of one layer have in common. */

export function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** Smallest rectangle that holds every visible pixel. */
export function visibleBounds(canvas) {
  const { width, height } = canvas;
  if (!width || !height) return null;
  const data = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!data[(y * width + x) * 4 + 3]) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export function cutOut(source, x, y, width, height, outWidth = width, outHeight = height) {
  const canvas = canvasOf(outWidth, outHeight);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, -x * outWidth / width, -y * outHeight / height,
    source.width * outWidth / width, source.height * outHeight / height);
  return canvas;
}

/** The active layer and its visible part, or null after telling what is wrong. */
export function pixelLayerFor(task, getLayer, rasterize) {
  let layer = getLayer();
  if (layer?.kind === 'placed') {
    rasterize(layer);
    layer = getLayer();
  }
  if (!layer?.canvas || (layer.kind && layer.kind !== 'raster')) {
    showToast(`Select an image layer to ${task}`);
    return null;
  }
  if (isLayerPixelLocked(state, layer)) {
    showToast(`Unlock the pixels of this layer to ${task} it`);
    return null;
  }
  const bounds = visibleBounds(layer.canvas);
  if (!bounds || bounds.width < 2 || bounds.height < 2) {
    showToast('This layer is empty. Select a layer with a picture.');
    return null;
  }
  return { layer, bounds, offset: state.layerOffsets.get(layer.id) || { x: 0, y: 0 } };
}
