/**
 * Reads the brushes in a Photoshop .abr file: picture tips, and plain round ones
 * as size and hardness. Texture, scattering and other dynamics are left out.
 */
import { unpackBits } from './psd.js';

const MAX_SIDE = 8192;
const MAX_BRUSHES = 2000;

class Reader {
  constructor(bytes, at = 0) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.at = at;
  }

  take(size) {
    const from = this.at;
    if (size < 0 || from + size > this.bytes.length) throw new RangeError('The brush file ends too early');
    this.at += size;
    return from;
  }

  byte() { return this.bytes[this.take(1)]; }
  short() { return this.view.getInt16(this.take(2)); }
  long() { return this.view.getInt32(this.take(4)); }
  size() { return this.view.getUint32(this.take(4)); }
  double() { return this.view.getFloat64(this.take(8)); }

  ascii(length) {
    const from = this.take(length);
    return String.fromCharCode(...this.bytes.subarray(from, from + length));
  }

  text() {
    const length = this.size();
    const from = this.take(length * 2);
    let out = '';
    for (let i = 0; i < length; i += 1) out += String.fromCharCode(this.view.getUint16(from + i * 2));
    return out.replace(/\0+$/, '');
  }

  id() { return this.ascii(this.size() || 4); }
}

/** Photoshop's nested key/value format, as plain objects. */
function readValue(reader, type, depth) {
  if (depth > 40) throw new RangeError('The brush file is nested too deeply');
  if (type === 'Objc' || type === 'GlbO') return readDescriptor(reader, depth + 1);
  if (type === 'VlLs') {
    const list = [];
    for (let left = reader.size(); left > 0; left -= 1) list.push(readValue(reader, reader.ascii(4), depth + 1));
    return list;
  }
  if (type === 'TEXT') return reader.text();
  if (type === 'UntF') { reader.take(4); return reader.double(); }
  if (type === 'doub') return reader.double();
  if (type === 'long') return reader.long();
  if (type === 'comp') { reader.take(8); return null; }
  if (type === 'bool') return !!reader.byte();
  if (type === 'enum') { reader.id(); return reader.id(); }
  if (type === 'type' || type === 'GlbC') { reader.text(); return reader.id(); }
  if (type === 'tdta' || type === 'alis') { reader.take(reader.size()); return null; }
  throw new RangeError(`Unknown value "${type}" in the brush file`);
}

function readDescriptor(reader, depth = 0) {
  reader.text();
  const out = { class: reader.id() };
  for (let left = reader.size(); left > 0; left -= 1) {
    const key = reader.id().trim();
    out[key] = readValue(reader, reader.ascii(4), depth);
  }
  return out;
}

/** Bounds, depth and pixels of one tip; 255 is where the brush paints. */
function readTip(reader, end) {
  const top = reader.long();
  const left = reader.long();
  const height = reader.long() - top;
  const width = reader.long() - left;
  const bytes = reader.short() === 16 ? 2 : 1;
  const packed = reader.byte() === 1;
  if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) return null;
  const rowBytes = width * bytes;
  const data = new Uint8Array(width * height);
  const lengths = packed ? Array.from({ length: height }, () => reader.short() & 0xffff) : null;
  for (let y = 0; y < height; y += 1) {
    const size = packed ? lengths[y] : rowBytes;
    const from = reader.take(size);
    if (reader.at > end) throw new RangeError('The brush file ends too early');
    const row = packed
      ? unpackBits(reader.bytes.subarray(from, from + size), 0, rowBytes)
      : reader.bytes.subarray(from, from + size);
    for (let x = 0; x < width; x += 1) data[y * width + x] = row[x * bytes];
  }
  return { width, height, data };
}

const percent = (value, fallback) => (
  Number.isFinite(value) ? Math.max(1, Math.min(200, Math.round(value))) : fallback
);

function readOld(reader, version) {
  const brushes = [];
  for (let left = Math.min(reader.short(), MAX_BRUSHES); left > 0; left -= 1) {
    const type = reader.short();
    const size = reader.size();
    const end = reader.at + size;
    if (end > reader.bytes.length) break;
    reader.take(4);
    const spacing = percent(reader.short(), 25);
    if (type === 1) {
      const diameter = reader.short();
      reader.take(4);
      brushes.push({ name: '', size: diameter, spacing, softness: 100 - reader.short() });
    } else if (type === 2) {
      const name = version === 2 ? reader.text() : '';
      reader.take(9);
      const tip = readTip(reader, end);
      if (tip) brushes.push({ name, size: Math.max(tip.width, tip.height), spacing, tip });
    }
    reader.at = end;
  }
  return brushes;
}

function readNew(reader, subversion) {
  const tips = new Map();
  let listed = [];
  while (reader.at + 12 <= reader.bytes.length && reader.ascii(4) === '8BIM') {
    const tag = reader.ascii(4);
    const size = reader.size();
    const end = Math.min(reader.at + size, reader.bytes.length);
    if (tag === 'samp') {
      while (reader.at + 4 < end && tips.size < MAX_BRUSHES) {
        const length = reader.size();
        const next = reader.at + length + (4 - length % 4) % 4;
        const key = reader.ascii(reader.byte());
        reader.take(subversion === 1 ? 10 : 264);
        const tip = readTip(reader, end);
        if (tip) tips.set(key, tip);
        reader.at = next;
      }
    } else if (tag === 'desc') {
      // Without the list the tips are still good, only nameless.
      try {
        reader.take(4);
        listed = readDescriptor(reader).Brsh || [];
      } catch { listed = []; }
    }
    reader.at = end + (4 - size % 4) % 4;
  }
  const brushes = [];
  const used = new Set();
  for (const entry of Array.isArray(listed) ? listed.slice(0, MAX_BRUSHES) : []) {
    const shape = entry?.Brsh;
    if (!shape) continue;
    const base = { name: entry.Nm || shape.Nm || '', size: shape.Dmtr, spacing: percent(shape.Spcn, 25) };
    const tip = tips.get(shape.sampledData);
    if (tip) {
      used.add(shape.sampledData);
      brushes.push({ ...base, size: base.size || Math.max(tip.width, tip.height), tip });
    } else if (shape.class === 'computedBrush') {
      brushes.push({ ...base, softness: 100 - (shape.Hrdn ?? 100) });
    }
  }
  for (const [key, tip] of tips) {
    if (!used.has(key)) brushes.push({ name: '', size: Math.max(tip.width, tip.height), spacing: 25, tip });
  }
  return brushes;
}

/**
 * @returns {{name: string, size: number, spacing: number, softness?: number,
 *   tip?: {width: number, height: number, data: Uint8Array}}[]}
 */
export function parseAbr(arrayBuffer) {
  const reader = new Reader(new Uint8Array(arrayBuffer));
  const version = reader.short();
  if (version === 1 || version === 2) return readOld(reader, version);
  if (version >= 6 && version <= 10) {
    const subversion = reader.short();
    if (subversion === 1 || subversion === 2) return readNew(reader, subversion);
  }
  throw new RangeError('This is not a Photoshop brush file that can be read');
}
