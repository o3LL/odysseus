"""Content-aware scaling keeps what stands out and gives up the plain parts."""
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODULE = (ROOT / "static/js/editor/content-aware-scale.js").as_uri()

SCENE = """
const W = 120, H = 80, source = new Uint8ClampedArray(W * H * 4);
const inside = (x, y) => (x - 78) ** 2 + (y - 40) ** 2 < 18 ** 2;
for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
  const value = inside(x, y) ? ((x >> 1) % 2 ? 20 : 110) : 200;
  source.set([value, value, value, 255], (y * W + x) * 4);
}
const disc = (data, w, h) => {
  let left = w, right = -1, top = h, bottom = -1;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    if (data[(y * w + x) * 4] > 150) continue;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return [right - left + 1, bottom - top + 1];
};
const scaled = (scaler, sx, sy, zoom = 1) => {
  const map = scaler(sx, sy), w = Math.round(map.width * zoom), h = Math.round(map.height * zoom);
  return { map, w, h, data: renderScaleMap(source, W, H, map, new Uint8ClampedArray(w * h * 4), w, h) };
};
"""


def run(body):
    script = f"import {{ createContentAwareScaler, renderScaleMap }} from {json.dumps(MODULE)};{SCENE}{body}"
    done = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, timeout=30)
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout)


def test_full_size_changes_no_pixel():
    assert run("const r = scaled(createContentAwareScaler(source, W, H), 1, 1);"
               "console.log(JSON.stringify(r.data.every((v, i) => v === source[i])));") is True


def test_the_subject_keeps_its_size_when_the_picture_changes():
    sizes = run("""
        const scaler = createContentAwareScaler(source, W, H), before = disc(source, W, H);
        console.log(JSON.stringify([[0.6, 1], [1.4, 1], [1, 1.3]].map(([sx, sy]) => {
          const r = scaled(scaler, sx, sy), now = disc(r.data, r.w, r.h);
          return [r.w, r.h, now[0] - before[0], now[1] - before[1]];
        })));""")
    assert [size[:2] for size in sizes] == [[72, 80], [168, 80], [120, 104]]
    for _, _, wider, taller in sizes:
        assert abs(wider) <= 2 and abs(taller) <= 8


def test_a_kept_area_is_not_cut():
    # The plain left half is the only thing worth cutting, unless it is kept.
    kept = run("""
        const keep = new Uint8Array(W * H).map((_, i) => (i % W < 50 ? 1 : 0));
        const { map } = scaled(createContentAwareScaler(source, W, H, keep), 0.7, 1);
        const row = [...map.x.slice(0, map.width)];
        console.log(JSON.stringify(row.filter((x) => x < 50).length));""")
    assert kept == 50


def test_sizes_stay_within_the_limits_and_going_back_gives_the_same_result():
    wide, tall, same = run("""
        const scaler = createContentAwareScaler(source, W, H);
        const first = scaler(0.8, 0.8).x.slice();
        const small = scaler(0.01, 9);
        const again = scaler(0.8, 0.8).x;
        console.log(JSON.stringify([small.width, small.height, first.every((v, i) => v === again[i])]));""")
    assert (wide, tall, same) == (60, 120, True)


def test_escape_reaches_the_editor_windows():
    editor = (ROOT / "static/js/galleryEditor.js").read_text(encoding="utf-8")
    assert "document.querySelector('.ge-liquify:not([hidden])')" in editor
    for name in ("liquify-dialog.js", "content-aware-scale-dialog.js"):
        assert "data-window-cancel" in (ROOT / "static/js/editor" / name).read_text(encoding="utf-8")
