import json
import shutil
import subprocess
from pathlib import Path

import pytest

MODULE = Path(__file__).resolve().parents[1] / "static/js/editor/puppet-warp.js"

SCRIPT = """
const m = await import(process.argv[1]);
const size = 200;
const source = new Uint8ClampedArray(size * size * 4);
const shown = (x, y) => (x >= 20 && x < 60 && y >= 10 && y < 190) || (x >= 60 && x < 180 && y >= 40 && y < 60);
for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
  if (shown(x, y)) source.set([x, y, 120, y % 2 ? 255 : 128], (y * size + x) * 4);
}
const mesh = m.createPuppetMesh(shown, size, size, 8);
const out = new Uint8ClampedArray(source.length);
m.renderPuppet(mesh, source, size, size, 1, out, size, size, 0, 0);
const same = out.reduce((most, value, i) => Math.max(most, Math.abs(value - source[i])), 0);
const pin = (x, y, to) => {
  const i = m.nearestPoint(mesh, x, y);
  mesh.pins.set(i, to || { x: mesh.points[i * 2], y: mesh.points[i * 2 + 1] });
  return i;
};
pin(40, 16); pin(40, 184); pin(40, 48);
const hand = pin(172, 50, { x: 140, y: 130 });
let calls = 0;
while (!m.relaxPuppetMesh(mesh) && calls < 100) calls += 1;
const shift = (x, y) => {
  const i = m.nearestPoint(mesh, x, y, Infinity, mesh.rest);
  return Math.hypot(mesh.points[i * 2] - mesh.rest[i * 2], mesh.points[i * 2 + 1] - mesh.rest[i * 2 + 1]);
};
const result = {
  same, calls,
  hand: [mesh.points[hand * 2], mesh.points[hand * 2 + 1]],
  body: shift(40, 120), arm: shift(150, 50),
  missed: m.nearestPoint(mesh, 150, 150, 1),
};
m.resetPuppetMesh(mesh);
result.reset = mesh.pins.size + shift(150, 50);
console.log(JSON.stringify(result));
"""


@pytest.mark.skipif(shutil.which("node") is None, reason="node is required")
def test_puppet_mesh_bends_around_its_pins():
    run = subprocess.run(
        ["node", "--input-type=module", "-e", SCRIPT, MODULE.as_uri()],
        capture_output=True, text=True, timeout=60,
    )
    assert run.returncode == 0, run.stderr
    result = json.loads(run.stdout)
    # Unmoved, the picture stays as it is, also where it is half transparent.
    assert result["same"] <= 1
    assert result["calls"] < 100
    assert result["hand"] == [140, 130]
    assert result["body"] < 10 < result["arm"]
    assert result["missed"] == -1
    assert result["reset"] == 0
