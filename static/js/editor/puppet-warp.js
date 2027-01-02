/**
 * Puppet Warp: a mesh over the visible pixels that bends as rigidly as it can
 * around its pins. Parts are tied together only where the picture is, so an arm
 * moves without the body beside it. Pure array maths, so it also runs in Node.
 */

const SETTLED = 0.02;

/**
 * @param {(x: number, y: number) => boolean} visible whether a source pixel counts
 * @param {number} step distance between mesh points in source pixels
 */
export function createPuppetMesh(visible, width, height, step) {
  // One more cell on every side, so that the edge of the picture stays smooth.
  const columns = Math.ceil(width / step) + 2;
  const rows = Math.ceil(height / step) + 2;
  const filled = new Uint8Array(columns * rows);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!visible(x, y)) continue;
      // A pixel at the rim of a cell blends into the next one.
      for (const sy of [y - 1, y + 1]) {
        for (const sx of [x - 1, x + 1]) {
          filled[(Math.floor(sy / step) + 1) * columns + Math.floor(sx / step) + 1] = 1;
        }
      }
    }
  }
  const index = new Int32Array((columns + 1) * (rows + 1)).fill(-1);
  const rest = [];
  const triangles = [];
  const edges = new Map();
  const point = (column, row) => {
    const at = row * (columns + 1) + column;
    if (index[at] < 0) {
      index[at] = rest.length / 2;
      rest.push((column - 1) * step, (row - 1) * step);
    }
    return index[at];
  };
  const tie = (a, b) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    edges.set(key, (edges.get(key) || 0) + 1);
  };
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      if (!filled[row * columns + column]) continue;
      const a = point(column, row);
      const b = point(column + 1, row);
      const c = point(column + 1, row + 1);
      const d = point(column, row + 1);
      triangles.push(a, b, c, a, c, d);
      tie(a, b); tie(b, c); tie(d, c); tie(a, d);
    }
  }
  const count = rest.length / 2;
  const neighbours = Array.from({ length: count }, () => []);
  for (const [key, weight] of edges) {
    const [a, b] = key.split(',').map(Number);
    neighbours[a].push(b, weight);
    neighbours[b].push(a, weight);
  }
  return {
    width, height, step, count,
    rest: Float64Array.from(rest),
    points: Float64Array.from(rest),
    triangles: Int32Array.from(triangles),
    neighbours,
    pins: new Map(),
  };
}

export function nearestPoint(mesh, x, y, limit = Infinity, points = mesh.points) {
  let best = -1;
  let distance = limit * limit;
  for (let i = 0; i < mesh.count; i += 1) {
    const d = (points[i * 2] - x) ** 2 + (points[i * 2 + 1] - y) ** 2;
    if (d < distance) { distance = d; best = i; }
  }
  return best;
}

export function resetPuppetMesh(mesh) {
  mesh.pins.clear();
  mesh.points.set(mesh.rest);
}

/** Least-squares positions for the given rotations; pins stay where they are. */
function solvePositions(mesh, cos, sin) {
  const { count, neighbours, points, rest, pins } = mesh;
  for (let axis = 0; axis < 2; axis += 1) {
    const residual = new Float64Array(count);
    const direction = new Float64Array(count);
    const applied = new Float64Array(count);
    const diagonal = new Float64Array(count);
    let energy = 0;
    for (let i = 0; i < count; i += 1) {
      if (pins.has(i)) continue;
      const near = neighbours[i];
      for (let n = 0; n < near.length; n += 2) {
        const j = near[n];
        const w = near[n + 1];
        const ex = rest[i * 2] - rest[j * 2];
        const ey = rest[i * 2 + 1] - rest[j * 2 + 1];
        const turned = axis
          ? (sin[i] + sin[j]) * ex + (cos[i] + cos[j]) * ey
          : (cos[i] + cos[j]) * ex - (sin[i] + sin[j]) * ey;
        residual[i] += w * (turned / 2 - points[i * 2 + axis] + points[j * 2 + axis]);
        diagonal[i] += w;
      }
      direction[i] = residual[i] / diagonal[i];
      energy += residual[i] * direction[i];
    }
    for (let round = 0; round < 40 && energy > 1e-6; round += 1) {
      let curve = 0;
      for (let i = 0; i < count; i += 1) {
        if (pins.has(i)) continue;
        const near = neighbours[i];
        let sum = 0;
        for (let n = 0; n < near.length; n += 2) sum += near[n + 1] * (direction[i] - direction[near[n]]);
        applied[i] = sum;
        curve += sum * direction[i];
      }
      if (!(curve > 0)) break;
      const length = energy / curve;
      let next = 0;
      for (let i = 0; i < count; i += 1) {
        if (pins.has(i)) continue;
        points[i * 2 + axis] += length * direction[i];
        residual[i] -= length * applied[i];
        next += residual[i] * residual[i] / diagonal[i];
      }
      const keep = next / energy;
      energy = next;
      for (let i = 0; i < count; i += 1) {
        if (!pins.has(i)) direction[i] = residual[i] / diagonal[i] + keep * direction[i];
      }
    }
  }
}

/** Moves the mesh towards its pins. Returns true once it has come to rest. */
export function relaxPuppetMesh(mesh, rounds = 8) {
  const { count, neighbours, points, rest, pins } = mesh;
  if (!pins.size) return true;
  for (const [i, pin] of pins) {
    points[i * 2] = pin.x;
    points[i * 2 + 1] = pin.y;
  }
  const cos = new Float64Array(count);
  const sin = new Float64Array(count);
  let moved = 0;
  for (let round = 0; round < rounds; round += 1) {
    for (let i = 0; i < count; i += 1) {
      const near = neighbours[i];
      let dot = 0;
      let cross = 0;
      for (let n = 0; n < near.length; n += 2) {
        const j = near[n];
        const ax = rest[j * 2] - rest[i * 2];
        const ay = rest[j * 2 + 1] - rest[i * 2 + 1];
        const bx = points[j * 2] - points[i * 2];
        const by = points[j * 2 + 1] - points[i * 2 + 1];
        dot += near[n + 1] * (ax * bx + ay * by);
        cross += near[n + 1] * (ax * by - ay * bx);
      }
      const length = Math.hypot(dot, cross);
      cos[i] = length ? dot / length : 1;
      sin[i] = length ? cross / length : 0;
    }
    const before = Float64Array.from(points);
    solvePositions(mesh, cos, sin);
    moved = 0;
    for (let i = 0; i < before.length; i += 1) moved = Math.max(moved, Math.abs(points[i] - before[i]));
    if (moved < SETTLED) return true;
  }
  return false;
}

/** Smallest whole-pixel rectangle around the bent mesh. */
export function puppetBounds(mesh, scale = 1) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let i = 0; i < mesh.count; i += 1) {
    left = Math.min(left, mesh.points[i * 2]);
    right = Math.max(right, mesh.points[i * 2]);
    top = Math.min(top, mesh.points[i * 2 + 1]);
    bottom = Math.max(bottom, mesh.points[i * 2 + 1]);
  }
  const x = Math.floor(left * scale);
  const y = Math.floor(top * scale);
  return { x, y, width: Math.ceil(right * scale) - x, height: Math.ceil(bottom * scale) - y };
}

/**
 * Draws the bent picture into `out`, whose top left corner is `originX, originY`
 * in scaled coordinates. `source` holds the picture at `scale` times the mesh.
 */
export function renderPuppet(mesh, source, sourceWidth, sourceHeight, scale, out, outWidth, outHeight, originX, originY) {
  const { points, rest, triangles } = mesh;
  const px = new Float64Array(3);
  const py = new Float64Array(3);
  const sx = new Float64Array(3);
  const sy = new Float64Array(3);
  // Neighbouring triangles both hold the pixels on their common edge.
  const drawnBy = new Int32Array(outWidth * outHeight).fill(-1);
  const touching = (a, b) => {
    let common = 0;
    for (let i = 0; i < 3; i += 1) for (let k = 0; k < 3; k += 1) if (triangles[a + i] === triangles[b + k]) common += 1;
    return common > 0;
  };
  const pixel = (x, y) => (x < 0 || y < 0 || x >= sourceWidth || y >= sourceHeight ? -1 : (y * sourceWidth + x) * 4);
  for (let t = 0; t < triangles.length; t += 3) {
    for (let k = 0; k < 3; k += 1) {
      const i = triangles[t + k] * 2;
      px[k] = points[i] * scale - originX;
      py[k] = points[i + 1] * scale - originY;
      sx[k] = rest[i] * scale;
      sy[k] = rest[i + 1] * scale;
    }
    const area = (px[1] - px[0]) * (py[2] - py[0]) - (px[2] - px[0]) * (py[1] - py[0]);
    if (!area) continue;
    const x0 = Math.max(0, Math.ceil(Math.min(px[0], px[1], px[2]) - 0.5));
    const x1 = Math.min(outWidth - 1, Math.floor(Math.max(px[0], px[1], px[2]) - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(py[0], py[1], py[2]) - 0.5));
    const y1 = Math.min(outHeight - 1, Math.floor(Math.max(py[0], py[1], py[2]) - 0.5));
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const dx = x + 0.5 - px[0];
        const dy = y + 0.5 - py[0];
        const b = (dx * (py[2] - py[0]) - dy * (px[2] - px[0])) / area;
        const c = (dy * (px[1] - px[0]) - dx * (py[1] - py[0])) / area;
        if (b < -1e-9 || c < -1e-9 || b + c > 1 + 1e-9) continue;
        const at = y * outWidth + x;
        if (drawnBy[at] >= 0 && (b < 1e-9 || c < 1e-9 || b + c > 1 - 1e-9) && touching(drawnBy[at], t)) continue;
        drawnBy[at] = t;
        const u = sx[0] + b * (sx[1] - sx[0]) + c * (sx[2] - sx[0]) - 0.5;
        const v = sy[0] + b * (sy[1] - sy[0]) + c * (sy[2] - sy[0]) - 0.5;
        // Rounding would otherwise blur a picture that has not moved.
        const u0 = Math.floor(u + 1e-6);
        const v0 = Math.floor(v + 1e-6);
        const fu = Math.max(0, u - u0);
        const fv = Math.max(0, v - v0);
        let red = 0;
        let green = 0;
        let blue = 0;
        let alpha = 0;
        for (let corner = 0; corner < 4; corner += 1) {
          const right = corner & 1;
          const down = corner >> 1;
          const from = pixel(u0 + right, v0 + down);
          if (from < 0) continue;
          const weight = (right ? fu : 1 - fu) * (down ? fv : 1 - fv) * source[from + 3];
          red += source[from] * weight;
          green += source[from + 1] * weight;
          blue += source[from + 2] * weight;
          alpha += weight;
        }
        if (alpha <= 0) continue;
        const o = at * 4;
        // A part that bends over another one covers it.
        const under = (out[o + 3] / 255) * (1 - alpha / 255);
        const total = alpha / 255 + under;
        out[o] = (red / 255 + out[o] * under) / total;
        out[o + 1] = (green / 255 + out[o + 1] * under) / total;
        out[o + 2] = (blue / 255 + out[o + 2] * under) / total;
        out[o + 3] = total * 255;
      }
    }
  }
  return out;
}
