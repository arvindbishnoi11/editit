import type { FilterParams, RatioKey } from './types';
import { clamp, lerp } from './helpers';

// ---------- canvas ratios ----------

export interface RatioDef {
  key: RatioKey;
  label: string;
  w: number;
  h: number;
}

export const RATIOS: RatioDef[] = [
  { key: '9:16', label: '9:16', w: 1080, h: 1920 },
  { key: '16:9', label: '16:9', w: 1920, h: 1080 },
  { key: '1:1', label: '1:1', w: 1080, h: 1080 },
  { key: '4:5', label: '4:5', w: 1080, h: 1350 },
  { key: '4:3', label: '4:3', w: 1440, h: 1080 },
  { key: 'orig', label: 'Original', w: 1920, h: 1080 },
];

export function resolveRatio(
  key: RatioKey,
  origW: number,
  origH: number
): { w: number; h: number } {
  if (key === 'orig') {
    const w = origW > 0 ? origW : 1920;
    const h = origH > 0 ? origH : 1080;
    return { w, h };
  }
  const def = RATIOS.find((r) => r.key === key) ?? RATIOS[0];
  return { w: def.w, h: def.h };
}

// ---------- filters ----------

export const NEUTRAL_FILTER: FilterParams = {
  brightness: 1,
  contrast: 1,
  saturate: 1,
  sepia: 0,
  grayscale: 0,
  hue: 0,
};

export interface FilterPreset {
  key: string;
  label: string;
  params: FilterParams;
}

export const FILTER_PRESETS: FilterPreset[] = [
  { key: 'none', label: 'Original', params: { ...NEUTRAL_FILTER } },
  { key: 'vivid', label: 'Vivid', params: { brightness: 1.06, contrast: 1.14, saturate: 1.45, sepia: 0, grayscale: 0, hue: 0 } },
  { key: 'cinema', label: 'Cinema', params: { brightness: 0.98, contrast: 1.18, saturate: 1.05, sepia: 0.08, grayscale: 0, hue: -6 } },
  { key: 'retro', label: 'Retro', params: { brightness: 1.04, contrast: 0.94, saturate: 0.82, sepia: 0.35, grayscale: 0, hue: 4 } },
  { key: 'noir', label: 'Noir', params: { brightness: 1.02, contrast: 1.3, saturate: 0, sepia: 0, grayscale: 1, hue: 0 } },
  { key: 'mono', label: 'Mono', params: { brightness: 1.05, contrast: 1.05, saturate: 0, sepia: 0, grayscale: 1, hue: 0 } },
  { key: 'cool', label: 'Cool', params: { brightness: 1.0, contrast: 1.06, saturate: 1.1, sepia: 0, grayscale: 0, hue: 14 } },
  { key: 'warm', label: 'Warm', params: { brightness: 1.04, contrast: 1.02, saturate: 1.12, sepia: 0.16, grayscale: 0, hue: -8 } },
  { key: 'golden', label: 'Golden', params: { brightness: 1.08, contrast: 1.04, saturate: 1.2, sepia: 0.3, grayscale: 0, hue: -12 } },
  { key: 'fade', label: 'Fade', params: { brightness: 1.1, contrast: 0.82, saturate: 0.78, sepia: 0.12, grayscale: 0, hue: 0 } },
  { key: 'cyber', label: 'Cyber', params: { brightness: 1.0, contrast: 1.22, saturate: 1.5, sepia: 0, grayscale: 0, hue: 160 } },
  { key: 'teal', label: 'Teal&Orange', params: { brightness: 1.0, contrast: 1.12, saturate: 1.25, sepia: 0.1, grayscale: 0, hue: -14 } },
  { key: 'dream', label: 'Dream', params: { brightness: 1.12, contrast: 0.92, saturate: 1.05, sepia: 0.18, grayscale: 0, hue: 8 } },
  { key: 'vhs', label: 'VHS', params: { brightness: 0.96, contrast: 1.1, saturate: 1.3, sepia: 0.22, grayscale: 0, hue: 10 } },
];

export function getFilterPreset(key: string): FilterPreset {
  return FILTER_PRESETS.find((p) => p.key === key) ?? FILTER_PRESETS[0];
}

/** merge preset + custom adjustments, blended by intensity (0..1) */
export function resolveFilterParams(
  presetKey: string,
  intensity: number,
  overrides: Partial<FilterParams> | undefined
): FilterParams {
  const preset = getFilterPreset(presetKey).params;
  const k = clamp(intensity, 0, 1);
  const out: FilterParams = { ...NEUTRAL_FILTER };
  (Object.keys(out) as (keyof FilterParams)[]).forEach((key) => {
    const target = overrides && overrides[key] !== undefined ? (overrides[key] as number) : preset[key];
    const neutral = NEUTRAL_FILTER[key];
    out[key] = lerp(neutral, target, k);
  });
  return out;
}

export function filterCssString(p: FilterParams): string {
  const parts: string[] = [];
  if (Math.abs(p.brightness - 1) > 0.005) parts.push(`brightness(${p.brightness.toFixed(3)})`);
  if (Math.abs(p.contrast - 1) > 0.005) parts.push(`contrast(${p.contrast.toFixed(3)})`);
  if (Math.abs(p.saturate - 1) > 0.005) parts.push(`saturate(${p.saturate.toFixed(3)})`);
  if (p.sepia > 0.005) parts.push(`sepia(${p.sepia.toFixed(3)})`);
  if (p.grayscale > 0.005) parts.push(`grayscale(${p.grayscale.toFixed(3)})`);
  if (Math.abs(p.hue) > 0.5) parts.push(`hue-rotate(${p.hue.toFixed(1)}deg)`);
  return parts.join(' ');
}

export function filterCss(presetKey: string, intensity: number, overrides?: Partial<FilterParams>): string {
  if (presetKey === 'none' && (!overrides || Object.keys(overrides).length === 0)) return 'none';
  if (intensity <= 0 && (!overrides || Object.keys(overrides).length === 0)) return 'none';
  return filterCssString(resolveFilterParams(presetKey, intensity, overrides));
}

// ---------- transitions ----------

export const TRANSITIONS: { key: string; label: string }[] = [
  { key: 'none', label: 'None' },
  { key: 'fade', label: 'Cross Fade' },
  { key: 'white', label: 'White Flash' },
  { key: 'slide', label: 'Slide' },
  { key: 'zoom', label: 'Zoom' },
  { key: 'wipe', label: 'Wipe' },
  { key: 'blur', label: 'Blur' },
  { key: 'circle', label: 'Iris' },
  { key: 'spin', label: 'Spin' },
  { key: 'bounce', label: 'Bounce' },
  { key: 'glitch', label: 'Glitch' },
];

// ---------- video effects (per clip) ----------

export interface VideoFxDef {
  key: string;
  label: string;
  icon: string; // emoji shown on the card
  kind: 'post' | 'particle' | 'mod';
}

export const VIDEO_FX: VideoFxDef[] = [
  // post-processing (frame is re-composited)
  { key: 'glitch', label: 'Glitch', icon: '👾', kind: 'post' },
  { key: 'vhs', label: 'Retro VHS', icon: '📼', kind: 'post' },
  { key: 'oldFilm', label: 'Old Film', icon: '🎞️', kind: 'post' },
  // motion-style modifiers (cheap per-frame transforms/filters)
  { key: 'zoomPulse', label: 'Zoom Pulse', icon: '🔎', kind: 'mod' },
  { key: 'heartbeat', label: 'Heartbeat', icon: '💓', kind: 'mod' },
  { key: 'wobble', label: 'Wobble', icon: '🌊', kind: 'mod' },
  { key: 'hueCycle', label: 'Rainbow', icon: '🌈', kind: 'mod' },
  { key: 'flash', label: 'Flash', icon: '⚡', kind: 'mod' },
  { key: 'blurPulse', label: 'Blur Pulse', icon: '🌫️', kind: 'mod' },
  { key: 'camShake', label: 'Cam Shake', icon: '📳', kind: 'mod' },
  // deterministic particle / light overlays
  { key: 'snow', label: 'Snow', icon: '❄️', kind: 'particle' },
  { key: 'rain', label: 'Rain', icon: '🌧️', kind: 'particle' },
  { key: 'sparkle', label: 'Sparkle', icon: '✨', kind: 'particle' },
  { key: 'confetti', label: 'Confetti', icon: '🎊', kind: 'particle' },
  { key: 'hearts', label: 'Hearts', icon: '💕', kind: 'particle' },
  { key: 'bubbles', label: 'Bubbles', icon: '🫧', kind: 'particle' },
  { key: 'embers', label: 'Fire Embers', icon: '🔥', kind: 'particle' },
  { key: 'bokeh', label: 'Bokeh', icon: '🔮', kind: 'particle' },
  { key: 'starfield', label: 'Starfield', icon: '🌠', kind: 'particle' },
  { key: 'lightLeak', label: 'Light Leak', icon: '🌅', kind: 'particle' },
  { key: 'lensFlare', label: 'Lens Flare', icon: '☀️', kind: 'particle' },
  { key: 'fireworks', label: 'Fireworks', icon: '🎆', kind: 'particle' },
  { key: 'rainbow', label: 'Rainbow', icon: '🌈', kind: 'particle' },
  { key: 'matrix', label: 'Matrix Code', icon: '🟩', kind: 'particle' },
];

export const POST_FX_KEYS = VIDEO_FX.filter((f) => f.kind === 'post').map((f) => f.key);
export const PARTICLE_FX_KEYS = VIDEO_FX.filter((f) => f.kind === 'particle').map((f) => f.key);

// ---------- blend modes ----------

export const BLENDS: { key: string; label: string }[] = [
  { key: 'normal', label: 'Normal' },
  { key: 'screen', label: 'Screen' },
  { key: 'multiply', label: 'Multiply' },
  { key: 'overlay', label: 'Overlay' },
  { key: 'lighten', label: 'Lighten' },
  { key: 'darken', label: 'Darken' },
];

// ---------- camera motion ----------

export const MOTIONS: { key: string; label: string; icon: string }[] = [
  { key: 'none', label: 'None', icon: '⏹' },
  { key: 'zoomIn', label: 'Zoom In', icon: '🔍' },
  { key: 'zoomOut', label: 'Zoom Out', icon: '🔭' },
  { key: 'kenBurns', label: 'Ken Burns', icon: '🎥' },
  { key: 'panLeft', label: 'Pan Left', icon: '◀️' },
  { key: 'panRight', label: 'Pan Right', icon: '▶️' },
  { key: 'panUp', label: 'Pan Up', icon: '🔼' },
  { key: 'panDown', label: 'Pan Down', icon: '🔽' },
];

// ---------- voice effects ----------

export const VOICE_FX: { key: string; label: string }[] = [
  { key: 'none', label: 'Original' },
  { key: 'echo', label: 'Echo' },
  { key: 'space', label: 'Space' },
  { key: 'robot', label: 'Robot' },
];

// ---------- sticker animations ----------

export const STICKER_ANIMS: { key: string; label: string }[] = [
  { key: 'none', label: 'None' },
  { key: 'bounce', label: 'Bounce' },
  { key: 'pulse', label: 'Pulse' },
  { key: 'spin', label: 'Spin' },
  { key: 'float', label: 'Float' },
  { key: 'shake', label: 'Shake' },
];

// ---------- text ----------

export const FONT_FACES: { key: string; label: string; css: string }[] = [
  { key: 'sans', label: 'Sans', css: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
  { key: 'serif', label: 'Serif', css: 'Georgia, "Times New Roman", serif' },
  { key: 'mono', label: 'Mono', css: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace' },
  { key: 'round', label: 'Round', css: '"Trebuchet MS", "Comic Sans MS", system-ui, sans-serif' },
  { key: 'impact', label: 'Bold', css: 'Impact, "Arial Black", system-ui, sans-serif' },
  { key: 'script', label: 'Script', css: '"Brush Script MT", "Segoe Script", cursive' },
];

export function fontCss(key: string): string {
  return (FONT_FACES.find((f) => f.key === key) ?? FONT_FACES[0]).css;
}

export const TEXT_ANIMS: { key: string; label: string }[] = [
  { key: 'none', label: 'None' },
  { key: 'fade', label: 'Fade' },
  { key: 'rise', label: 'Rise' },
  { key: 'pop', label: 'Pop' },
  { key: 'bounce', label: 'Bounce' },
  { key: 'type', label: 'Typewriter' },
  { key: 'slide', label: 'Slide' },
  { key: 'swing', label: 'Swing' },
  { key: 'roll', label: 'Roll' },
  { key: 'glitch', label: 'Glitch' },
];

export const TEXT_COLORS = [
  '#FFFFFF', '#0B0D12', '#19E5A0', '#0FA2FF', '#FFD166',
  '#FF5470', '#B388FF', '#7CF5D5', '#FF9F1C', '#9BE564',
];

export const BG_COLORS = ['#000000', '#0B0D12', '#FFFFFF', '#101828', '#1B2447', '#3A1040', '#0E3B33', '#40121A'];

// ---------- stickers ----------

export const STICKER_EMOJIS = [
  '😀','😂','🤣','😍','🥳','😎','🤩','😜','🥰','😭',
  '😤','🤯','👽','🤖','💀','👻','🎃','💩','🙈','🔥',
  '⭐','🌟','✨','⚡','💥','💫','🎉','🎊','🎈','🎯',
  '❤️','🧡','💛','💚','💙','💜','🖤','💝','💯','💢',
  '👍','👎','👏','🙌','🤝','✌️','🤞','💪','👀','🫶',
  '🌈','☀️','🌙','⛄','🌊','🍀','🌸','🌺','🍁','🌵',
  '🍕','🍔','🍟','🍿','🍩','🍦','☕','🍉','🍓','🍒',
  '⚽','🏀','🎮','🎧','🎸','🎬','📸','🚀','✈️','🏎️',
];

// ---------- export ----------

export const EXPORT_QUALITIES: { key: string; label: string; shortSide: number; bps: number }[] = [
  { key: 'sd', label: 'SD 480p', shortSide: 480, bps: 2_500_000 },
  { key: 'hd', label: 'HD 720p', shortSide: 720, bps: 5_000_000 },
  { key: 'fhd', label: 'FHD 1080p', shortSide: 1080, bps: 10_000_000 },
  { key: 'max', label: 'Original', shortSide: 0, bps: 16_000_000 },
];

export const FPS_OPTIONS = [24, 30, 60];

const REC_CANDIDATES: { mime: string; ext: string }[] = [
  { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
  { mime: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4' },
  { mime: 'video/mp4', ext: 'mp4' },
  { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
  { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
  { mime: 'video/webm', ext: 'webm' },
];

export function pickRecorderFormat(): { mime: string; ext: string } {
  if (typeof MediaRecorder === 'undefined') return { mime: '', ext: 'webm' };
  for (const c of REC_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(c.mime)) return c;
    } catch {
      /* ignore */
    }
  }
  return { mime: '', ext: 'webm' };
}

export const DEFAULT_TEXT_STYLE = {
  size: 7,
  color: '#FFFFFF',
  bg: 'none' as const,
  bgColor: '#19E5A0',
  font: 'sans',
  bold: true,
  italic: false,
  align: 'center' as const,
  shadow: true,
  outline: false,
};