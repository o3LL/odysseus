/**
 * Background Eraser: clears pixels under a round brush that look like the
 * background color and keeps the rest. Pure array maths.
 */

/** Color of a pixel, or null where the picture is (nearly) transparent. */
export function backgroundColorAt(data, width, x, y) {
  const i = (y * width + x) * 4;
  return data[i + 3] < 128 ? null : [data[i], data[i + 1], data[i + 2]];
}

/**
 * Pixels close to `color` go, a narrow band beyond the tolerance goes partly.
 * What stays of those loses its share of the background, so no fringe is left.
 */
export function eraseBackground(data, width, height, color, { cx, cy, radius, core, alpha, tolerance }) {
  const band = Math.max(8, tolerance * 0.5);
  const inner = radius * core;
  const falloff = Math.max(0.5, radius - inner);
  let changed = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (!data[i + 3]) continue;
      const reach = (radius - Math.hypot(x + 0.5 - cx, y + 0.5 - cy)) / falloff;
      if (reach <= 0) continue;
      const off = Math.max(
        Math.abs(data[i] - color[0]), Math.abs(data[i + 1] - color[1]), Math.abs(data[i + 2] - color[2]),
      );
      const match = Math.min(1, 1 - (off - tolerance) / band);
      if (match <= 0) continue;
      const gone = match * Math.min(1, reach) * alpha;
      if (match < 1) {
        for (let c = 0; c < 3; c += 1) data[i + c] = (data[i + c] - color[c] * gone) / (1 - gone);
      }
      data[i + 3] *= 1 - gone;
      changed += 1;
    }
  }
  return changed;
}
