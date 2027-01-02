/**
 * Content-aware scaling by seam carving.
 *
 * Seams are found on a small copy of the picture. The result is a map from every
 * output pixel to its place in the source, which renders the preview and the full
 * size alike. Pure array maths, so it also runs in Node tests.
 */

export const MIN_SCALE = 0.5;
export const MAX_SCALE = 1.5;
const PROTECTED_COST = 1e4;

function brightness(rgba) {
  const out = new Float32Array(rgba.length / 4);
  for (let i = 0, o = 0; i < out.length; i += 1, o += 4) {
    const alpha = rgba[o + 3] / 255;
    out[i] = (rgba[o] * 0.299 + rgba[o + 1] * 0.587 + rgba[o + 2] * 0.114 + 64) * alpha;
  }
  return out;
}

/**
 * Removes vertical seams one by one, cheapest first. `rank` holds the order in
 * which each pixel went, so every width down to the last seam can be read from it.
 */
function createSeamOrder(light, cost, width, height) {
  const rank = new Int32Array(width * height).fill(width);
  const values = Float32Array.from(light);
  const extra = Float32Array.from(cost);
  const columns = new Int32Array(width * height);
  for (let i = 0; i < columns.length; i += 1) columns[i] = i % width;
  const from = new Int8Array(width * height);
  let previous = new Float64Array(width);
  let current = new Float64Array(width);
  let left = width;
  let removed = 0;

  const removeSeam = () => {
    previous.fill(0);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      const above = y ? row - width : row;
      for (let x = 0; x < left; x += 1) {
        const before = values[row + (x ? x - 1 : x)];
        const after = values[row + (x < left - 1 ? x + 1 : x)];
        const top = values[above + x];
        // The edge that appears once the two neighbours meet (forward energy).
        const joined = Math.abs(after - before);
        let best = previous[x] + joined;
        let step = 0;
        if (y && x) {
          const diagonal = previous[x - 1] + joined + Math.abs(top - before);
          if (diagonal < best) { best = diagonal; step = -1; }
        }
        if (y && x < left - 1) {
          const diagonal = previous[x + 1] + joined + Math.abs(top - after);
          if (diagonal < best) { best = diagonal; step = 1; }
        }
        current[x] = best + extra[row + x];
        from[row + x] = step;
      }
      [previous, current] = [current, previous];
    }
    let x = 0;
    for (let i = 1; i < left; i += 1) if (previous[i] < previous[x]) x = i;
    for (let y = height - 1; y >= 0; y -= 1) {
      const row = y * width;
      const at = row + x;
      const step = from[at];
      rank[row + columns[at]] = removed;
      for (const array of [values, extra, columns]) array.copyWithin(at, at + 1, row + left);
      x += step;
    }
    left -= 1;
    removed += 1;
  };

  return {
    rank,
    upTo(count) {
      while (removed < count && left > 1) removeSeam();
    },
  };
}

/** Source column of every output pixel for a new width. */
function columnMap(order, width, height, outWidth) {
  const count = Math.abs(width - outWidth);
  order.upTo(count);
  const map = new Float32Array(outWidth * height);
  const grow = outWidth > width;
  for (let y = 0; y < height; y += 1) {
    let o = y * outWidth;
    for (let x = 0; x < width; x += 1) {
      const onSeam = order.rank[y * width + x] < count;
      if (grow || !onSeam) map[o++] = x;
      if (grow && onSeam) map[o++] = x + 0.5;
    }
  }
  return map;
}

function transpose(array, width, height) {
  const out = new array.constructor(array.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) out[x * height + y] = array[y * width + x];
  }
  return out;
}

/** Reads a map that changes along x, blending between neighbours. */
function sampleRow(map, width, y, x) {
  const at = Math.max(0, Math.min(width - 1, x));
  const x0 = Math.floor(at);
  const x1 = Math.min(width - 1, x0 + 1);
  const row = y * width;
  return map[row + x0] + (map[row + x1] - map[row + x0]) * (at - x0);
}

const clampSize = (size, scale) =>
  Math.max(1, Math.round(size * Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale))));

/**
 * @param {Uint8ClampedArray} rgba small copy of the picture
 * @param {Uint8Array|Uint8ClampedArray|null} keep pixels above 0 keep their shape
 * @returns {(scaleX: number, scaleY: number) => { width, height, sourceWidth, sourceHeight, x, y }}
 */
export function createContentAwareScaler(rgba, width, height, keep = null) {
  const light = brightness(rgba);
  const cost = new Float32Array(width * height);
  if (keep) for (let i = 0; i < cost.length; i += 1) cost[i] = keep[i] ? PROTECTED_COST : 0;
  const columns = createSeamOrder(light, cost, width, height);
  let rows = null;
  let rowsWidth = 0;

  return (scaleX, scaleY) => {
    const outWidth = clampSize(width, scaleX);
    const outHeight = clampSize(height, scaleY);
    const across = columnMap(columns, width, height, outWidth);
    const mapX = new Float32Array(outWidth * outHeight);
    const mapY = new Float32Array(outWidth * outHeight);
    if (outHeight !== height && rowsWidth !== outWidth) {
      // The rows are looked for in the picture that has its new width already.
      const pick = (array) => {
        const out = new Float32Array(outWidth * height);
        for (let i = 0; i < out.length; i += 1) {
          out[i] = array[Math.floor(i / outWidth) * width + Math.floor(across[i])];
        }
        return transpose(out, outWidth, height);
      };
      rows = createSeamOrder(pick(light), pick(cost), height, outWidth);
      rowsWidth = outWidth;
    }
    const down = outHeight === height ? null
      : transpose(columnMap(rows, height, outWidth, outHeight), outHeight, outWidth);
    for (let y = 0; y < outHeight; y += 1) {
      for (let x = 0; x < outWidth; x += 1) {
        const i = y * outWidth + x;
        const sourceY = down ? down[i] : y;
        const y0 = Math.floor(sourceY);
        const y1 = Math.min(height - 1, y0 + 1);
        const upper = across[y0 * outWidth + x];
        mapX[i] = upper + (across[y1 * outWidth + x] - upper) * (sourceY - y0);
        mapY[i] = sourceY;
      }
    }
    return { width: outWidth, height: outHeight, sourceWidth: width, sourceHeight: height, x: mapX, y: mapY };
  };
}

/** Renders source pixels of any size through the map into an RGBA array of any size. */
export function renderScaleMap(source, sourceWidth, sourceHeight, map, out, outWidth, outHeight) {
  const toSourceX = sourceWidth / map.sourceWidth;
  const toSourceY = sourceHeight / map.sourceHeight;
  const maxX = sourceWidth - 1;
  const maxY = sourceHeight - 1;
  for (let y = 0; y < outHeight; y += 1) {
    const mapAtY = (y + 0.5) * map.height / outHeight - 0.5;
    const rowY = Math.max(0, Math.min(map.height - 1, mapAtY));
    const row0 = Math.floor(rowY);
    const row1 = Math.min(map.height - 1, row0 + 1);
    const rowPart = rowY - row0;
    for (let x = 0; x < outWidth; x += 1) {
      const mapAtX = (x + 0.5) * map.width / outWidth - 0.5;
      const read = (values) => {
        const first = sampleRow(values, map.width, row0, mapAtX);
        return row0 === row1 ? first : first + (sampleRow(values, map.width, row1, mapAtX) - first) * rowPart;
      };
      // Outside the centres of the border pixels the map runs on unscaled.
      const overX = mapAtX - Math.max(0, Math.min(map.width - 1, mapAtX));
      const overY = mapAtY - rowY;
      const sx = Math.max(0, Math.min(maxX, (read(map.x) + overX + 0.5) * toSourceX - 0.5));
      const sy = Math.max(0, Math.min(maxY, (read(map.y) + overY + 0.5) * toSourceY - 0.5));
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      const a = (y0 * sourceWidth + x0) * 4;
      const b = x0 < maxX ? a + 4 : a;
      const below = y0 < maxY ? sourceWidth * 4 : 0;
      const wa = (1 - fx) * (1 - fy) * source[a + 3];
      const wb = fx * (1 - fy) * source[b + 3];
      const wc = (1 - fx) * fy * source[a + below + 3];
      const wd = fx * fy * source[b + below + 3];
      const alpha = wa + wb + wc + wd;
      const o = (y * outWidth + x) * 4;
      if (alpha > 0) {
        for (let c = 0; c < 3; c += 1) {
          out[o + c] = (source[a + c] * wa + source[b + c] * wb
            + source[a + below + c] * wc + source[b + below + c] * wd) / alpha;
        }
      }
      out[o + 3] = alpha;
    }
  }
  return out;
}
