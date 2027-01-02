const STORAGE_KEY = 'odysseus.editor.brush-presets.v1';

const BUILT_INS = [
  { id: 'soft-round', name: 'Soft Round', size: 80, opacity: 100, flow: 35, softness: 100, spacing: 12, smoothing: 25, blendMode: 'source-over' },
  { id: 'hard-round', name: 'Hard Round', size: 24, opacity: 100, flow: 100, softness: 0, spacing: 18, smoothing: 15, blendMode: 'source-over' },
  { id: 'detail', name: 'Detail', size: 6, opacity: 100, flow: 70, softness: 20, spacing: 10, smoothing: 55, blendMode: 'source-over' },
  { id: 'pixel-1px', name: 'Pixel', size: 1, opacity: 100, flow: 100, softness: 0, spacing: 1, smoothing: 0, blendMode: 'source-over', pixel: true },
];

export function loadBrushPresets(storage = globalThis.localStorage) {
  let custom = [];
  try {
    const parsed = JSON.parse(storage?.getItem(STORAGE_KEY) || '[]');
    if (Array.isArray(parsed)) custom = parsed.filter(item => item && typeof item.name === 'string');
  } catch {}
  return [...BUILT_INS.map(item => ({ ...item, builtIn: true })), ...custom];
}

export function saveCustomBrushPresets(presets, storage = globalThis.localStorage) {
  const custom = (presets || []).filter(item => item && !item.builtIn);
  storage?.setItem(STORAGE_KEY, JSON.stringify(custom));
}

export function captureBrushPreset(state, name) {
  return {
    id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: String(name || 'Brush').trim() || 'Brush',
    size: state.brushSize,
    opacity: state.brushOpacity,
    flow: state.brushFlow,
    softness: state.brushSoftness,
    spacing: state.brushSpacing,
    smoothing: state.brushSmoothing,
    blendMode: state.brushBlendMode,
    pixel: !!state.brushPixel,
    ...(state.brushTipId ? { tip: state.brushTipId } : {}),
  };
}

/** Presets and picture tips for the brushes read from a Photoshop file. */
export function importedBrushPresets(brushes, fileName) {
  const base = String(fileName || '').replace(/\.abr$/i, '').trim() || 'Brush';
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const tips = [];
  const presets = brushes.map((brush, index) => {
    const id = `abr-${stamp}-${index}`;
    if (brush.tip) tips.push({ id, ...brush.tip });
    return {
      id,
      name: brush.name.trim() || `${base} ${index + 1}`,
      size: Math.max(1, Math.min(800, Math.round(brush.size) || 1)),
      opacity: 100,
      flow: 100,
      // 300 is a brush without any hard core.
      softness: Math.max(0, Math.min(300, Math.round((brush.softness || 0) * 3))),
      spacing: Math.min(100, brush.spacing),
      smoothing: 15,
      blendMode: 'source-over',
      ...(brush.tip ? { tip: id } : {}),
    };
  });
  return { presets, tips };
}

export function applyBrushPreset(state, preset) {
  if (!preset) return;
  state.brushSize = preset.size;
  state.brushOpacity = preset.opacity;
  state.brushFlow = preset.flow;
  state.brushSoftness = preset.softness;
  state.brushSpacing = preset.spacing;
  state.brushSmoothing = preset.smoothing;
  state.brushBlendMode = preset.blendMode || 'source-over';
  state.brushPixel = !!preset.pixel;
  state.brushTip = null;
  state.brushTipId = null;
}
