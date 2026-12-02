/* Per-clip video effects engine.
 * Everything is a deterministic function of time `t` (no state), so scrubbing,
 * playback and export all produce identical frames.
 */
import type { ClipFx, MotionType } from '../lib/types';
import { clamp } from '../lib/helpers';

// ---------- deterministic randomness ----------

/** stable pseudo-random in [0,1) from integer-ish inputs */
export function rnd(i: number, s: number): number {
  const x = Math.sin(i * 127.1 + s * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export function hashId(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 100000;
}

export function easeOutBack(p: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = clamp(p, 0, 1) - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
}

// ---------- camera motion ----------

export interface MotionState {
  scale: number;
  offX: number;
  offY: number;
  rot: number;
}

/** p = 0..1 progress through the clip */
export function computeMotion(type: MotionType | undefined, p: number, W: number, H: number): MotionState | null {
  if (!type || type === 'none') return null;
  const s: MotionState = { scale: 1, offX: 0, offY: 0, rot: 0 };
  switch (type) {
    case 'zoomIn':
      s.scale = 1 + 0.28 * p;
      break;
    case 'zoomOut':
      s.scale = 1.28 - 0.28 * p;
      break;
    case 'kenBurns':
      s.scale = 1.05 + 0.2 * p;
      s.offX = Math.sin(p * Math.PI) * W * 0.035;
      s.offY = (p - 0.5) * H * 0.05;
      break;
    case 'panLeft':
      s.scale = 1.18;
      s.offX = (0.5 - p) * W * 0.14;
      break;
    case 'panRight':
      s.scale = 1.18;
      s.offX = -(0.5 - p) * W * 0.14;
      break;
    case 'panUp':
      s.scale = 1.18;
      s.offY = (p - 0.5) * H * 0.14;
      break;
    case 'panDown':
      s.scale = 1.18;
      s.offY = -(p - 0.5) * H * 0.14;
      break;
    default:
      return null;
  }
  return s;
}

// ---------- per-frame modifiers from the fx list ----------

export interface FxMod {
  scaleMul: number;
  rot: number;
  offX: number;
  offY: number;
  alpha: number;
  blur: number;
  hue: number;
  flash: number; // white overlay 0..1
  dark: number; // black overlay 0..1
}

const MOD_KEYS = new Set(['zoomPulse', 'heartbeat', 'wobble', 'hueCycle', 'flash', 'blurPulse', 'camShake']);

export function computeFxMod(fx: ClipFx[] | undefined, t: number, seed: number): FxMod {
  const m: FxMod = { scaleMul: 1, rot: 0, offX: 0, offY: 0, alpha: 1, blur: 0, hue: 0, flash: 0, dark: 0 };
  if (!fx) return m;
  for (const f of fx) {
    const a = clamp(f.amount, 0, 1);
    if (a <= 0.001 || !MOD_KEYS.has(f.key)) continue;
    switch (f.key) {
      case 'zoomPulse':
        m.scaleMul *= 1 + 0.09 * a * Math.sin(t * 4.2);
        break;
      case 'heartbeat': {
        const beat = (t * 1.5 + seed * 0.01) % 1;
        const bump = Math.exp(-Math.pow((beat - 0.12) * 9, 2)) + 0.6 * Math.exp(-Math.pow((beat - 0.38) * 9, 2));
        m.scaleMul *= 1 + 0.07 * a * bump;
        break;
      }
      case 'wobble':
        m.rot += Math.sin(t * 3.1) * 7 * a;
        m.offX += Math.cos(t * 2.3) * W_HINT * a * 0.01;
        break;
      case 'hueCycle':
        m.hue += (t * 55 * a) % 360;
        break;
      case 'flash': {
        const s = Math.sin(t * 7.5 + seed);
        m.flash = Math.max(m.flash, Math.pow(Math.max(0, s), 12) * a);
        break;
      }
      case 'blurPulse':
        m.blur += (0.5 + 0.5 * Math.sin(t * 2.6)) * 7 * a;
        break;
      case 'camShake': {
        const f2 = Math.floor(t * 22);
        m.offX += (rnd(f2, seed) - 0.5) * 2 * 26 * a * 0.01 * Math.min(W_HINT, H_HINT) * 3;
        m.offY += (rnd(f2 + 57, seed) - 0.5) * 2 * 26 * a * 0.01 * Math.min(W_HINT, H_HINT) * 3;
        break;
      }
      default:
        break;
    }
  }
  return m;
}

// hint dims replaced at call time via scratch module; used only as gentle scale
let W_HINT = 720;
let H_HINT = 1280;
export function setFxHintDims(w: number, h: number): void {
  W_HINT = w;
  H_HINT = h;
}

export function hasPostFx(fx: ClipFx[] | undefined): boolean {
  if (!fx) return false;
  return fx.some((f) => f.key === 'glitch' || f.key === 'vhs' || f.key === 'oldFilm' && f.amount > 0.001);
}

export function amountOf(fx: ClipFx[] | undefined, key: string): number {
  const f = fx?.find((x) => x.key === key);
  return f ? clamp(f.amount, 0, 1) : 0;
}

// ---------- scratch canvas for post passes ----------

let scratch: HTMLCanvasElement | null = null;
let scratchCtx: CanvasRenderingContext2D | null = null;

export function getScratch(W: number, H: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  try {
    if (!scratch) {
      scratch = document.createElement('canvas');
      scratchCtx = scratch.getContext('2d');
    }
    if (!scratch || !scratchCtx) return null;
    if (scratch.width !== W || scratch.height !== H) {
      scratch.width = W;
      scratch.height = H;
    }
    scratchCtx.setTransform(1, 0, 0, 1, 0, 0);
    scratchCtx.globalAlpha = 1;
    scratchCtx.globalCompositeOperation = 'source-over';
    scratchCtx.filter = 'none';
    scratchCtx.clearRect(0, 0, W, H);
    return { canvas: scratch, ctx: scratchCtx };
  } catch {
    return null;
  }
}

// ---------- post-processing composites (scratch -> main) ----------

let scanPattern: CanvasPattern | null = null;
let noisePattern: CanvasPattern | null = null;

function getScanPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (scanPattern) return scanPattern;
  try {
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 4;
    const x = c.getContext('2d');
    if (!x) return null;
    x.fillStyle = 'rgba(0,0,0,0.55)';
    x.fillRect(0, 0, 4, 2);
    scanPattern = ctx.createPattern(c, 'repeat');
    return scanPattern;
  } catch {
    return null;
  }
}

function getNoisePattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (noisePattern) return noisePattern;
  try {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const x = c.getContext('2d');
    if (!x) return null;
    const img = x.createImageData(128, 128);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 90;
    }
    x.putImageData(img, 0, 0);
    noisePattern = ctx.createPattern(c, 'repeat');
    return noisePattern;
  } catch {
    return null;
  }
}

/** composite the scratch-rendered clip frame onto the main canvas with post effects */
export function compositePost(
  ctx: CanvasRenderingContext2D,
  scr: HTMLCanvasElement,
  W: number,
  H: number,
  t: number,
  fx: ClipFx[]
): void {
  const glitch = amountOf(fx, 'glitch');
  const vhs = amountOf(fx, 'vhs');
  const film = amountOf(fx, 'oldFilm');
  if (glitch + vhs + film <= 0.001) {
    ctx.drawImage(scr, 0, 0);
    return;
  }
  const f = Math.floor(t * 14);

  // gate weave for film
  let weaveX = 0;
  let weaveY = 0;
  if (film > 0) {
    weaveX = (rnd(f, 91) - 0.5) * 4 * film;
    weaveY = (rnd(f, 92) - 0.5) * 4 * film;
  }

  if (glitch > 0.001) {
    const rows = 12;
    for (let i = 0; i < rows; i++) {
      const y0 = (H * i) / rows;
      const h = H / rows + 1;
      const active = rnd(i, f) > 0.62;
      const off = active ? (rnd(i, f + 7) - 0.5) * W * 0.1 * glitch : 0;
      ctx.drawImage(scr, 0, y0, W, h, off + weaveX, y0 + weaveY, W, h);
    }
    // chromatic split
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.3 * glitch;
    try {
      ctx.filter = 'hue-rotate(80deg)';
      ctx.drawImage(scr, 4 * glitch + weaveX, weaveY);
      ctx.filter = 'hue-rotate(-80deg)';
      ctx.drawImage(scr, -4 * glitch + weaveX, weaveY);
    } catch {
      /* filter unsupported */
    }
    ctx.restore();
    if (rnd(f, 5) > 0.86) {
      // full-frame jump slice
      const jy = rnd(f, 6) * H;
      const jh = H * 0.08;
      ctx.drawImage(scr, 0, jy, W, jh, (rnd(f, 8) - 0.5) * W * 0.2 * glitch, jy, W, jh);
    }
  } else {
    ctx.drawImage(scr, weaveX, weaveY);
  }

  if (vhs > 0.001) {
    // tracking bands
    ctx.save();
    ctx.globalAlpha = 0.1 * vhs;
    const bandY = ((t * 60) % (H + 80)) - 40;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, bandY, W, 14 * vhs);
    ctx.restore();
    // scanlines
    const pat = getScanPattern(ctx);
    if (pat) {
      ctx.save();
      ctx.globalAlpha = 0.14 * vhs;
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
    // noise
    const np = getNoisePattern(ctx);
    if (np) {
      ctx.save();
      ctx.globalAlpha = 0.07 * vhs;
      const nf = Math.floor(t * 24);
      ctx.translate(-(nf * 37) % 128, -(nf * 53) % 128);
      ctx.fillStyle = np;
      ctx.fillRect(0, 0, W + 128, H + 128);
      ctx.restore();
    }
    // color bleed at the bottom edge
    ctx.save();
    ctx.globalAlpha = 0.25 * vhs;
    ctx.globalCompositeOperation = 'lighter';
    const grd = ctx.createLinearGradient(0, H * 0.92, 0, H);
    grd.addColorStop(0, 'rgba(255,0,120,0)');
    grd.addColorStop(1, 'rgba(255,0,180,0.5)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, H * 0.92, W, H * 0.08);
    ctx.restore();
  }

  if (film > 0.001) {
    // flicker
    const flick = 0.06 * film * (0.5 + 0.5 * Math.sin(t * 31) * rnd(Math.floor(t * 10), 3));
    if (flick > 0.004) {
      ctx.save();
      ctx.globalAlpha = flick;
      ctx.fillStyle = flick > 0 ? '#000000' : '#ffffff';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
    // dust specks
    ctx.save();
    ctx.fillStyle = 'rgba(20,16,10,0.5)';
    const df = Math.floor(t * 9);
    for (let i = 0; i < 9; i++) {
      if (rnd(i, df) > 0.55) continue;
      const dx = rnd(i, df + 1) * W;
      const dy = rnd(i, df + 2) * H;
      const dr = 1 + rnd(i, df + 3) * 2.4;
      ctx.globalAlpha = 0.25 + 0.35 * rnd(i, df + 4);
      ctx.beginPath();
      ctx.arc(dx, dy, dr, 0, Math.PI * 2);
      ctx.fill();
    }
    // hair scratch
    if (rnd(df, 11) > 0.6) {
      const sx = rnd(df, 12) * W;
      ctx.globalAlpha = 0.16;
      ctx.strokeStyle = '#f5efe0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.bezierCurveTo(sx + 8, H * 0.3, sx - 8, H * 0.6, sx + 4, H);
      ctx.stroke();
    }
    ctx.restore();
    // vignette
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, `rgba(10,8,4,${0.4 * film})`);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  }
}

// ---------- particle / light overlays ----------

const CONFETTI_COLORS = ['#19e5a0', '#0fa2ff', '#ffd166', '#ff5470', '#b388ff', '#7cf5d5'];

/** draw one particle/light fx overlay across the full frame */
export function drawFxOverlay(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  t: number,
  key: string,
  amount: number,
  seed: number
): void {
  const a = clamp(amount, 0, 1);
  if (a <= 0.004) return;
  switch (key) {
    case 'snow': {
      ctx.save();
      ctx.fillStyle = '#ffffff';
      const n = Math.round(46 * a) + 10;
      for (let i = 0; i < n; i++) {
        const speed = H * (0.05 + rnd(i, seed + 1) * 0.09);
        const x = (rnd(i, seed + 2) * W + Math.sin(t * (0.4 + rnd(i, seed + 5)) + i) * W * 0.04 + W) % W;
        const y = (rnd(i, seed + 3) * H + t * speed) % H;
        const r = 1 + rnd(i, seed + 4) * 3.2;
        ctx.globalAlpha = 0.35 + 0.5 * rnd(i, seed + 6);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      break;
    }
    case 'rain': {
      ctx.save();
      ctx.strokeStyle = 'rgba(190,215,255,0.55)';
      ctx.lineWidth = 1.2;
      const n = Math.round(60 * a) + 14;
      for (let i = 0; i < n; i++) {
        const speed = H * (0.5 + rnd(i, seed + 1) * 0.5);
        const x = (rnd(i, seed + 2) * W * 1.2 - W * 0.1 + t * W * 0.02 * (rnd(i, seed + 5) - 0.5) + W * 2) % (W * 1.2) - W * 0.1;
        const y = (rnd(i, seed + 3) * H + t * speed) % (H + 60) - 30;
        const len = 10 + rnd(i, seed + 4) * 16;
        ctx.globalAlpha = 0.25 + 0.45 * rnd(i, seed + 6);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - len * 0.18, y + len);
        ctx.stroke();
      }
      ctx.restore();
      break;
    }
    case 'sparkle': {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const n = Math.round(20 * a) + 6;
      for (let i = 0; i < n; i++) {
        const x = rnd(i, seed + 1) * W;
        const y = rnd(i, seed + 2) * H;
        const tw = Math.pow(Math.max(0, Math.sin(t * (1.4 + rnd(i, seed + 3) * 2) + i * 2.1)), 3);
        if (tw < 0.05) continue;
        const r = (2 + rnd(i, seed + 4) * 5) * (0.6 + tw * 0.8);
        ctx.globalAlpha = tw * 0.9;
        ctx.fillStyle = rnd(i, seed + 7) > 0.7 ? '#ffe9a8' : '#ffffff';
        // 4-point star
        ctx.beginPath();
        ctx.moveTo(x, y - r * 2);
        ctx.quadraticCurveTo(x, y, x + r * 2, y);
        ctx.quadraticCurveTo(x, y, x, y + r * 2);
        ctx.quadraticCurveTo(x, y, x - r * 2, y);
        ctx.quadraticCurveTo(x, y, x, y - r * 2);
        ctx.fill();
      }
      ctx.restore();
      break;
    }
    case 'confetti': {
      ctx.save();
      const n = Math.round(44 * a) + 12;
      for (let i = 0; i < n; i++) {
        const speed = H * (0.12 + rnd(i, seed + 1) * 0.16);
        const x = (rnd(i, seed + 2) * W + Math.sin(t * 1.3 + i * 1.7) * W * 0.05 + W) % W;
        const y = (rnd(i, seed + 3) * H + t * speed) % (H + 40) - 20;
        const rot = t * (2 + rnd(i, seed + 4) * 4) + i;
        const w = 4 + rnd(i, seed + 5) * 6;
        ctx.globalAlpha = 0.75 + 0.25 * rnd(i, seed + 6);
        ctx.fillStyle = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.fillRect(-w / 2, -w / 4, w, w / 2);
        ctx.restore();
      }
      ctx.restore();
      break;
    }
    case 'hearts': {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const n = Math.round(14 * a) + 5;
      for (let i = 0; i < n; i++) {
        const speed = H * (0.06 + rnd(i, seed + 1) * 0.07);
        const size = H * (0.02 + rnd(i, seed + 2) * 0.035);
        const x = (rnd(i, seed + 3) * W + Math.sin(t * 0.9 + i * 2.3) * W * 0.04 + W) % W;
        const y = (rnd(i, seed + 4) * H + t * speed) % (H + 60) - 30;
        ctx.globalAlpha = 0.55 + 0.4 * rnd(i, seed + 5);
        ctx.font = `${size}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
        ctx.fillText(rnd(i, seed + 6) > 0.5 ? '❤️' : '💕', x, y);
      }
      ctx.restore();
      break;
    }
    case 'bubbles': {
      ctx.save();
      const n = Math.round(20 * a) + 8;
      for (let i = 0; i < n; i++) {
        const speed = H * (0.07 + rnd(i, seed + 1) * 0.08);
        const r = 3 + rnd(i, seed + 2) * 14;
        const x = (rnd(i, seed + 3) * W + Math.sin(t * 1.1 + i) * W * 0.03 + W) % W;
        const y = H - ((rnd(i, seed + 4) * H + t * speed) % (H + 60)) + 30;
        ctx.globalAlpha = 0.28 + 0.3 * rnd(i, seed + 5);
        ctx.strokeStyle = 'rgba(200,235,255,0.9)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha *= 0.7;
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        ctx.beginPath();
        ctx.arc(x - r * 0.35, y - r * 0.35, Math.max(1, r * 0.18), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      break;
    }
    case 'embers': {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const n = Math.round(26 * a) + 8;
      for (let i = 0; i < n; i++) {
        const speed = H * (0.1 + rnd(i, seed + 1) * 0.14);
        const x = (rnd(i, seed + 2) * W + Math.sin(t * 1.7 + i * 2.9) * W * 0.03 + W) % W;
        const y = H - ((rnd(i, seed + 3) * H + t * speed) % (H + 50)) + 25;
        const r = 1 + rnd(i, seed + 4) * 2.6;
        const flick = 0.5 + 0.5 * Math.sin(t * 9 + i * 3.3);
        ctx.globalAlpha = (0.3 + 0.55 * flick) * (y / H) * 1.2;
        ctx.fillStyle = rnd(i, seed + 6) > 0.6 ? '#ffd166' : '#ff7b29';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      // warm glow at the bottom
      ctx.globalAlpha = 0.16 * a;
      const g = ctx.createLinearGradient(0, H, 0, H * 0.7);
      g.addColorStop(0, 'rgba(255,110,20,0.8)');
      g.addColorStop(1, 'rgba(255,110,20,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, H * 0.7, W, H * 0.3);
      ctx.restore();
      break;
    }
    case 'bokeh': {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const n = Math.round(12 * a) + 5;
      for (let i = 0; i < n; i++) {
        const r = Math.min(W, H) * (0.03 + rnd(i, seed + 1) * 0.09);
        const x = (rnd(i, seed + 2) * W + Math.sin(t * (0.2 + rnd(i, seed + 3) * 0.3) + i) * W * 0.05 + W) % W;
        const y = (rnd(i, seed + 4) * H + Math.cos(t * (0.15 + rnd(i, seed + 5) * 0.25) + i * 2) * H * 0.05 + H) % H;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        const col = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
        g.addColorStop(0, hexToRgba(col, 0.22 * a));
        g.addColorStop(0.7, hexToRgba(col, 0.1 * a));
        g.addColorStop(1, hexToRgba(col, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      break;
    }
    case 'starfield': {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = '#ffffff';
      const n = Math.round(50 * a) + 16;
      const cx = W / 2;
      const cy = H / 2;
      const maxR = Math.hypot(W, H) * 0.6;
      for (let i = 0; i < n; i++) {
        const ang = rnd(i, seed + 1) * Math.PI * 2;
        const phase = (rnd(i, seed + 2) + t * (0.25 + rnd(i, seed + 3) * 0.4)) % 1;
        const r0 = phase * maxR;
        const r1 = r0 + maxR * 0.08 * (0.4 + rnd(i, seed + 4));
        ctx.globalAlpha = phase * 0.7;
        ctx.lineWidth = 0.8 + rnd(i, seed + 5) * 1.4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
        ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
        ctx.stroke();
      }
      ctx.restore();
      break;
    }
    case 'lightLeak': {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const px = W * (0.5 + 0.55 * Math.sin(t * 0.35 + seed));
      const py = H * (0.35 + 0.4 * Math.cos(t * 0.27 + seed * 2));
      const r = Math.max(W, H) * (0.5 + 0.2 * Math.sin(t * 0.5));
      const g = ctx.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, `rgba(255,120,60,${0.34 * a})`);
      g.addColorStop(0.45, `rgba(255,60,120,${0.16 * a})`);
      g.addColorStop(1, 'rgba(255,60,120,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      const g2 = ctx.createLinearGradient(0, 0, W, H);
      g2.addColorStop(0, `rgba(255,200,80,${0.1 * a})`);
      g2.addColorStop(0.5, 'rgba(255,200,80,0)');
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
      break;
    }
    case 'lensFlare': {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const lx = W * (0.2 + 0.12 * Math.sin(t * 0.4 + seed));
      const ly = H * (0.18 + 0.1 * Math.cos(t * 0.31));
      const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, Math.min(W, H) * 0.5);
      g.addColorStop(0, `rgba(255,255,240,${0.5 * a})`);
      g.addColorStop(0.25, `rgba(255,230,180,${0.18 * a})`);
      g.addColorStop(1, 'rgba(255,230,180,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      // ghost dots along the axis to the opposite corner
      const tx = W - lx;
      const ty = H - ly;
      for (let i = 1; i <= 5; i++) {
        const k = i * 0.22;
        const gx = lx + tx * k;
        const gy = ly + ty * k;
        const gr = Math.min(W, H) * (0.015 + rnd(i, seed) * 0.05);
        const gg = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
        const col = i % 2 === 0 ? '140,220,255' : '255,170,90';
        gg.addColorStop(0, `rgba(${col},${0.2 * a})`);
        gg.addColorStop(1, `rgba(${col},0)`);
        ctx.fillStyle = gg;
        ctx.beginPath();
        ctx.arc(gx, gy, gr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      break;
    }
    case 'fireworks': {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const period = 1.5;
      for (let b = 0; b < 2; b++) {
        const tt = t + b * 0.75;
        const burstIdx = Math.floor(tt / period);
        const p = (tt % period) / period;
        const bx = W * (0.15 + rnd(burstIdx, seed + b) * 0.7);
        const by = H * (0.1 + rnd(burstIdx, seed + b + 31) * 0.45);
        const hue = Math.floor(rnd(burstIdx, seed + b + 77) * 360);
        const n = 24;
        const reach = Math.min(W, H) * 0.36;
        for (let i = 0; i < n; i++) {
          const ang = (i / n) * Math.PI * 2 + rnd(i, seed + b) * 0.5;
          const dist = reach * (1 - Math.pow(1 - p, 3));
          const px = bx + Math.cos(ang) * dist;
          const py = by + Math.sin(ang) * dist + p * p * H * 0.07;
          const alpha = Math.max(0, 1 - p) * 0.9 * a;
          ctx.fillStyle = `hsla(${(hue + i * 5) % 360}, 92%, 66%, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px, py, Math.max(0.6, Math.min(W, H) * 0.007 * (1 - p * 0.6)), 0, Math.PI * 2);
          ctx.fill();
        }
        if (p < 0.14) {
          const fr = Math.min(W, H) * 0.22;
          const g = ctx.createRadialGradient(bx, by, 0, bx, by, fr);
          g.addColorStop(0, `rgba(255,255,225,${(0.55 * (1 - p / 0.14) * a).toFixed(3)})`);
          g.addColorStop(1, 'rgba(255,255,225,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(bx, by, fr, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
      break;
    }
    case 'rainbow': {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const cols = ['#ff5470', '#ff9f1c', '#ffd166', '#9be564', '#19e5a0', '#0fa2ff', '#b388ff'];
      const bandH = (H / cols.length) * 1.6;
      ctx.globalAlpha = 0.3 * a;
      for (let i = 0; i < cols.length; i++) {
        const y = (((i / cols.length + t * 0.05) % 1.3) - 0.15) * H;
        const g = ctx.createLinearGradient(0, y, 0, y + bandH);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(0.5, cols[i]);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, y, W, bandH);
      }
      ctx.restore();
      break;
    }
    case 'matrix': {
      ctx.save();
      const cw = Math.max(8, H * 0.05);
      const cols = Math.max(4, Math.floor(W / cw));
      ctx.font = `${Math.floor(cw * 0.95)}px ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const step = Math.floor(t * 7);
      for (let i = 0; i < cols; i++) {
        const speed = H * (0.3 + rnd(i, seed + 3) * 0.55);
        const head = ((t * speed + rnd(i, seed) * H * 4) % (H * 1.7)) - H * 0.35;
        const len = 9;
        for (let k = 0; k < len; k++) {
          const y = head - k * cw * 1.15;
          if (y < -cw || y > H + cw) continue;
          const ch = String.fromCharCode(0x30a0 + Math.floor(rnd(i * 31 + k, step + seed) * 96));
          const alpha = Math.max(0, 1 - k / len) * 0.85 * a;
          ctx.fillStyle = k === 0 ? `rgba(225,255,225,${alpha.toFixed(3)})` : `rgba(35,225,95,${alpha.toFixed(3)})`;
          ctx.fillText(ch, i * cw + cw / 2, y);
        }
      }
      ctx.restore();
      break;
    }
    default:
      break;
  }
}

function hexToRgba(hex: string, a: number): string {
  const m = hex.replace('#', '');
  const r = parseInt(m.slice(0, 2), 16) || 0;
  const g = parseInt(m.slice(2, 4), 16) || 0;
  const b = parseInt(m.slice(4, 6), 16) || 0;
  return `rgba(${r},${g},${b},${a})`;
}