// ---------- core data model ----------

export type RatioKey = 'orig' | '9:16' | '16:9' | '1:1' | '4:5' | '4:3';

export type ClipKind = 'video' | 'image' | 'audio' | 'text' | 'sticker';
export type TrackKind = 'video' | 'audio' | 'text' | 'sticker';

export interface Asset {
  id: string;
  kind: 'video' | 'image' | 'audio';
  name: string;
  mime: string;
  size: number;
  duration: number; // seconds; 0 for images
  width: number; // 0 for audio
  height: number;
  createdAt: number;
  waveform?: number[]; // normalized peaks for audio
  poster?: string; // dataURL thumbnail
}

export interface FilterParams {
  brightness: number; // 1 = neutral
  contrast: number; // 1 = neutral
  saturate: number; // 1 = neutral
  sepia: number; // 0 = neutral
  grayscale: number; // 0 = neutral
  hue: number; // 0 = neutral (deg)
}

export interface ClipFilter {
  preset: string;
  intensity: number; // 0..1
  params: Partial<FilterParams>; // custom adjustments layered on the preset
}

export type TransitionType =
  | 'none'
  | 'fade'
  | 'white'
  | 'slide'
  | 'zoom'
  | 'wipe'
  | 'blur'
  | 'circle'
  | 'spin'
  | 'bounce'
  | 'glitch';

export type MotionType =
  | 'none'
  | 'zoomIn'
  | 'zoomOut'
  | 'kenBurns'
  | 'panLeft'
  | 'panRight'
  | 'panUp'
  | 'panDown';

export interface ClipFx {
  key: string;
  amount: number; // 0..1
}

export type VoiceFx = 'none' | 'echo' | 'space' | 'robot';

export type BlendMode = 'normal' | 'screen' | 'multiply' | 'overlay' | 'lighten' | 'darken';

/** user-saved color grade (custom filter) */
export interface CustomFilter {
  id: string;
  name: string;
  params: FilterParams;
}

export interface Transition {
  type: TransitionType;
  duration: number;
}

export interface ClipTransform {
  rotate: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
}

export interface BaseClip {
  id: string;
  kind: ClipKind;
  start: number; // timeline position, seconds
  volume: number; // 0..2
  muted: boolean;
}

export interface MediaClip extends BaseClip {
  kind: 'video' | 'image';
  assetId: string;
  in: number; // source in-point (seconds)
  out: number; // source out-point (seconds); for images this is virtual length
  speed: number;
  filter?: ClipFilter;
  transform?: ClipTransform;
  transition?: Transition; // transition FROM the previous video clip INTO this one
  thumbs?: string[]; // cached timeline thumbnails (dataURLs)
  fadeIn?: number; // seconds
  fadeOut?: number;
  motion?: MotionType; // ken-burns style camera motion
  fx?: ClipFx[]; // video effects (particles / post-processing)
  voiceFx?: VoiceFx; // audio effect for the clip's sound
  opacity?: number; // 0..1 clip opacity
  blend?: BlendMode; // blend mode with layers below
  bass?: number; // 0..1 low-shelf boost (dB handled by engine)
  treble?: number; // 0..1 high-shelf boost
  zoom?: number; // manual reframe zoom (0.5..4, 1 = fit)
  panX?: number; // manual reframe offset, fraction of width (-0.5..0.5)
  panY?: number; // manual reframe offset, fraction of height (-0.5..0.5)
}

export interface AudioClip extends BaseClip {
  kind: 'audio';
  assetId: string;
  in: number;
  out: number;
  fadeIn?: number;
  fadeOut?: number;
  voiceFx?: VoiceFx;
  bass?: number;
  treble?: number;
}

export type TextAnim =
  | 'none'
  | 'fade'
  | 'rise'
  | 'pop'
  | 'type'
  | 'slide'
  | 'bounce'
  | 'swing'
  | 'roll'
  | 'glitch';

export type StickerAnim = 'none' | 'bounce' | 'pulse' | 'spin' | 'float' | 'shake';

export interface TextStyle {
  size: number; // % of canvas height
  color: string;
  bg: 'none' | 'solid' | 'box';
  bgColor: string;
  font: string; // key into FONT_FACES
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  shadow: boolean;
  outline: boolean;
  opacity?: number; // 0..1
  rotation?: number; // degrees, free rotation around center
  letterSpacing?: number; // 0..1 (fraction of font size)
  lineHeight?: number; // 1..2.2
}

export interface TextClip extends BaseClip {
  kind: 'text';
  text: string;
  x: number; // -1..1 relative to canvas (0 = center)
  y: number;
  len: number; // seconds
  style: TextStyle;
  anim: TextAnim;
}

export interface StickerClip extends BaseClip {
  kind: 'sticker';
  emoji: string;
  size: number; // % of canvas height
  x: number;
  y: number;
  rotation: number; // degrees
  len: number;
  anim?: StickerAnim;
  opacity?: number; // 0..1
}

export type Clip = MediaClip | AudioClip | TextClip | StickerClip;

export interface Track {
  id: string;
  kind: TrackKind;
  clips: Clip[];
  muted?: boolean; // silence every clip on this track
  locked?: boolean; // ignore drag/trim gestures on this track
}

export interface GlobalEffects {
  vignette: number; // 0..1
  grain: number; // 0..1
  shake: number; // 0..1
  glow: number; // 0..1
}

export interface Project {
  id: string;
  name: string;
  ratio: RatioKey;
  origW: number; // resolved dimensions for ratio 'orig'
  origH: number;
  bg: { type: 'fill' | 'blur' | 'color'; color: string };
  tracks: Track[];
  effects: GlobalEffects;
  customFilters?: CustomFilter[];
  createdAt: number;
  updatedAt: number;
}

export interface ProjectMeta {
  id: string;
  name: string;
  cover?: string;
  duration: number;
  ratio: RatioKey;
  clipCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ExportItem {
  id: string;
  name: string;
  mime: string;
  ext: string;
  size: number;
  duration: number;
  createdAt: number;
}

// ---------- ui ----------

export type Screen = 'home' | 'editor';
export type TabKey =
  | 'edit'
  | 'audio'
  | 'text'
  | 'stickers'
  | 'motion'
  | 'filters'
  | 'speed'
  | 'transitions'
  | 'canvas'
  | 'effects';

export interface Toast {
  id: string;
  msg: string;
  kind: 'info' | 'ok' | 'error';
}

export interface ExportOpts {
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  mime: string;
  ext: string;
  silent: boolean;
}