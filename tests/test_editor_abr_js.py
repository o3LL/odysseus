"""Reading Photoshop brush files (.abr), and turning them into brush presets."""
import base64
import json
import shutil
import struct
import subprocess
from pathlib import Path

import pytest

EDITOR = Path(__file__).resolve().parents[1] / "static/js/editor"
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="node is required")

SCRIPT = """
const { parseAbr } = await import(process.argv[1]);
const { importedBrushPresets } = await import(process.argv[2]);
const bytes = Uint8Array.from(Buffer.from(process.argv[3], 'base64'));
try {
  const brushes = parseAbr(bytes.buffer);
  const made = importedBrushPresets(brushes, 'Set.abr');
  console.log(JSON.stringify({
    brushes: brushes.map(b => ({ ...b, tip: b.tip && [b.tip.width, b.tip.height, [...b.tip.data]] })),
    names: made.presets.map(p => p.name), softness: made.presets.map(p => p.softness),
    linked: made.tips.map(t => made.presets.find(p => p.tip === t.id).name),
  }));
} catch (error) { console.log(JSON.stringify({ error: error.name })); }
"""


def read(data: bytes):
    run = subprocess.run(
        ["node", "--input-type=module", "-e", SCRIPT, (EDITOR / "abr.js").as_uri(),
         (EDITOR / "brush-presets.js").as_uri(), base64.b64encode(data).decode()],
        capture_output=True, text=True, timeout=60,
    )
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout)


def text(value):
    return struct.pack(">I", len(value) + 1) + (value + "\0").encode("utf-16-be")


def key(value):
    raw = value.encode()
    return struct.pack(">I", 0 if len(raw) == 4 else len(raw)) + raw


def descriptor(kind, **items):
    return text("") + key(kind) + struct.pack(">I", len(items)) + b"".join(key(k) + v for k, v in items.items())


def objc(kind, **items):
    return b"Objc" + descriptor(kind, **items)


def unit(code, value):
    return b"UntF" + code + struct.pack(">d", value)


def sample(name, packed=False, depth=8):
    rows = [bytes([0, 255, 255, 255]), bytes([9, 9, 9, 9])]
    if depth == 16:
        rows = [b"".join(bytes([value, 77]) for value in row) for row in rows]
    body = b"".join(rows)
    if packed:
        body = struct.pack(">2h", 4, 2) + bytes([0, 0, 254, 255]) + bytes([253, 9])
    raw = bytes([len(name)]) + name.encode() + bytes(264)
    raw += struct.pack(">4ihB", 3, 5, 5, 9, depth, int(packed)) + body
    return struct.pack(">I", len(raw)) + raw + bytes(-len(raw) % 4)


def block(tag, body):
    return b"8BIM" + tag + struct.pack(">I", len(body)) + body + bytes(-len(body) % 4)


def new_file(listed=True):
    samples = sample("$one") + sample("$two", packed=True) + sample("$three", depth=16)
    data = struct.pack(">2h", 6, 2) + block(b"samp", samples)
    if not listed:
        return data + block(b"desc", b"\x00\x00\x00\x10broken")
    brushes = [
        objc("brushPreset", **{"Nm  ": b"TEXT" + text("Leaf"), "Brsh": objc(
            "sampledBrush", **{"Dmtr": unit(b"#Pxl", 40), "Spcn": unit(b"#Prc", 12), "sampledData": b"TEXT" + text("$two")})}),
        objc("brushPreset", **{"Nm  ": b"TEXT" + text("Round"), "Brsh": objc(
            "computedBrush", **{"Dmtr": unit(b"#Pxl", 9), "Hrdn": unit(b"#Prc", 75), "Spcn": unit(b"#Prc", 25)})}),
    ]
    listing = struct.pack(">I", 16) + descriptor("null", Brsh=b"VlLs" + struct.pack(">I", len(brushes)) + b"".join(brushes))
    return data + block(b"desc", listing)


PIXELS = [4, 2, [0, 255, 255, 255, 9, 9, 9, 9]]


def test_reads_names_sizes_and_shapes():
    got = read(new_file())
    assert got["brushes"][0] == {"name": "Leaf", "size": 40, "spacing": 12, "tip": PIXELS}
    assert got["brushes"][1] == {"name": "Round", "size": 9, "spacing": 25, "softness": 25}
    # Shapes that the list does not mention come last, 16 bits become 8.
    assert [brush["tip"] for brush in got["brushes"][2:]] == [PIXELS, PIXELS]
    assert got["names"] == ["Leaf", "Round", "Set 3", "Set 4"]
    assert got["softness"] == [0, 75, 0, 0]
    assert got["linked"] == ["Leaf", "Set 3", "Set 4"]


def test_an_unreadable_list_still_gives_the_shapes():
    got = read(new_file(listed=False))
    assert [brush["tip"] for brush in got["brushes"]] == [PIXELS] * 3


@pytest.mark.parametrize("data", [b"GIF89a....", new_file()[:330], struct.pack(">2h", 6, 9)])
def test_other_and_cut_off_files_are_refused(data):
    assert read(data) == {"error": "RangeError"}
