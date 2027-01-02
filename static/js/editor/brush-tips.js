/** Picture tips of imported brushes: kept in the browser, tinted for painting. */

const DB = 'odysseus.editor';
const STORE = 'brush-tips';

let opening = null;
// Also the only place where they are when the browser refuses storage.
const loaded = new Map();

function database() {
  opening ||= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

async function run(mode, work) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = work(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

function toCanvas({ width, height, data }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width, height);
  for (let i = 0; i < data.length; i += 1) image.data[i * 4 + 3] = data[i];
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** @returns {Promise<boolean>} whether the tips are still there after a reload */
export async function saveBrushTips(tips) {
  for (const tip of tips) loaded.set(tip.id, toCanvas(tip));
  try {
    await run('readwrite', store => { for (const tip of tips) store.put(tip); });
    return true;
  } catch { return false; }
}

export async function loadBrushTip(id) {
  if (!loaded.has(id)) {
    const tip = await run('readonly', store => store.get(id)).catch(() => null);
    if (!tip) return null;
    loaded.set(id, toCanvas(tip));
  }
  return loaded.get(id);
}

export async function deleteBrushTip(id) {
  loaded.delete(id);
  await run('readwrite', store => store.delete(id)).catch(() => {});
}

const stamps = new Map();
let stampsOf = null;

/** The tip in one color, its longer side `diameter` pixels. */
export function tintedTip(tip, diameter, color) {
  const size = Math.max(1, Math.round(diameter));
  if (stampsOf !== tip || stamps.size > 40) {
    stamps.clear();
    stampsOf = tip;
  }
  const key = `${size}|${color}`;
  if (!stamps.has(key)) {
    const scale = size / Math.max(tip.width, tip.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(tip.width * scale));
    canvas.height = Math.max(1, Math.round(tip.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(tip, 0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    stamps.set(key, canvas);
  }
  return stamps.get(key);
}
