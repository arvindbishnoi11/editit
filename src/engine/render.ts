import type { Asset, MediaClip, Project, StickerClip, TextClip } from '../lib/types';
import { clamp, clipLen, easeInOut, easeOut, getTrack } from '../lib/helpers';
import { filterCssString, fontCss, resolveFilterParams, resolveRatio, PARTICLE_FX_KEYS } from '../lib/constants';
import {
  compositePost,
  computeFxMod,
  computeMotion,
  drawFxOverlay,
  easeOutBack,
  getScratch,
  hashId,
  hasPostFx,
  rnd,
  setFxHintDims,
} from './fx';

export interface RenderOpts {
  canvas: HTMLCanvasElement;
  project: Project;
  t: number;
  targetW?: number; // overrides base resolution (export)
  targetH?: number;
  getVideo: (clip: MediaClip) => HTMLVideoElement | null;
  getImage: (assetId: string) => HTMLImageElement | null;
  getAsset: (assetId: string) => Asset | undefined;
}

interface Xf {
  alpha?: number;
  offX?: number;
  offY?: number;
  scale?: number;
  blur?: number; // extra blur px (transitions/effects)
  clipW?: number; // wipe reveal width 0..1
  clipCircle?: number; // iris reveal radius 0..1
  rotExtra?: number; // additive rotation degrees (motion/effects/transitions)
  hue?: number; // extra hue-rotate degrees
}

let supportsFilter = true;
let noiseCanvas: HTMLCanvasElement | null = null;

function getNoise(): HTMLCanvasElement | null {
  if (noiseCanvas) return noiseCanvas;
  try {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 160;
    const x = c.getContext('2d');
    if (!x) return null;
    const img = x.createImageData(160, 160);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 110 + Math.random() * 90;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    noiseCanvas = c;
    return c;
  } catch {
    return null;
  }
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

const BLEND_TO_GCO: Record<string, GlobalCompositeOperation> = {
  normal: 'source-over',
  screen: 'screen',
  multiply: 'multiply',
  overlay: 'overlay',
  lighten: 'lighten',
  darken: 'darken',
};

function shakeNoise(t: number, seed: number): number {
  return Math.sin(t * 41.3 + seed) * 0.6 + Math.sin(t * 17.7 + seed * 2.3) * 0.4;
}

export function renderFrame(o: RenderOpts): void {
  const { canvas, project, t } = o;
  const base = resolveRatio(project.ratio, project.origW, project.origH);
  const W = o.targetW ? Math.round(o.targetW) : base.w;
  const H = o.targetH ? Math.round(o.targetH) : base.h;
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  if (supportsFilter && typeof ctx.filter !== 'string') supportsFilter = false;
  setFxHintDims(W, H);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, W, H);

  // ----- global shake -----
  const shake = clamp(project.effects.shake, 0, 1);
  if (shake > 0) {
    const amp = shake * Math.min(W, H) * 0.03;
    ctx.translate(shakeNoise(t, 1) * amp, shakeNoise(t, 7.7) * amp);
  }

  // ----- video / image track -----
  const vt = getTrack(project, 'video');
  const clips = vt ? vt.clips : [];
  const active: MediaClip[] = [];
  for (const c of clips) {
    if (c.kind !== 'video' && c.kind !== 'image') continue;
    const len = clipLen(c);
    if (t >= c.start - 0.0005 && t < c.start + len + 0.0005) active.push(c as MediaClip);
  }

  if (active.length > 0) {
    // background pass
    if (project.bg.type === 'color') {
      ctx.fillStyle = project.bg.color;
      ctx.fillRect(-W, -H, W * 3, H * 3);
    } else if (project.bg.type === 'blur') {
      const first = active[0];
      const src = mediaSource(o, first);
      if (src) {
        drawWithFit(ctx, o, project, first, src.el, src.w, src.h, W, H, {
          mode: 'cover',
          blurPx: Math.max(6, Math.min(W, H) * 0.03),
          dim: 0.45,
          scaleMul: 1.12,
        });
      } else {
        ctx.fillStyle = '#11141b';
        ctx.fillRect(-W, -H, W * 3, H * 3);
      }
    }
  }

  // Detect transition pairs first: clip B with a transition overlaps the tail of A.
  const partnerOf = new Map<string, MediaClip>();
  for (const c of active) {
    const tr = c.transition;
    if (!tr || tr.type === 'none') continue;
    const idx = clips.indexOf(c);
    if (idx <= 0) continue;
    const prev = clips[idx - 1] as MediaClip;
    const prevEnd = prev.start + clipLen(prev);
    if (prevEnd > c.start - 0.0005 && t < c.start + tr.duration && active.includes(prev)) {
      partnerOf.set(c.id, prev);
    }
  }
  const paired = new Set<string>();
  for (const c of active) {
    if (partnerOf.has(c.id)) {
      const prev = partnerOf.get(c.id)!;
      paired.add(prev.id);
      paired.add(c.id);
    }
  }
  // singles first
  for (const c of active) {
    if (!paired.has(c.id)) drawMedia(ctx, o, project, c, 1, {}, W, H, t);
  }
  // then transition pairs (incoming stays on top)
  for (const c of active) {
    const partner = partnerOf.get(c.id);
    if (!partner) continue;
    const tr = c.transition!;
    const p = easeInOut(clamp((t - c.start) / Math.max(0.05, tr.duration), 0, 1));
    drawTransitionPair(ctx, o, project, partner, c, tr.type, p, W, H, t);
  }

  // ----- glow (video only) -----
  if (project.effects.glow > 0 && supportsFilter && active.length > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = project.effects.glow * 0.4;
    for (const c of active) {
      const src = mediaSource(o, c);
      if (!src) continue;
      drawWithFit(ctx, o, project, c, src.el, src.w, src.h, W, H, {
        mode: project.bg.type === 'fill' ? 'cover' : 'contain',
        blurPx: Math.max(4, Math.min(W, H) * 0.015),
        scaleMul: 1.02,
        filterOverride: 'brightness(1.2)',
      });
    }
    ctx.restore();
  }

  // ----- particle / light fx overlays -----
  for (const c of active) {
    if (!c.fx) continue;
    const seed = hashId(c.id);
    c.fx.forEach((f, i) => {
      if (!PARTICLE_FX_KEYS.includes(f.key)) return;
      drawFxOverlay(ctx, W, H, t, f.key, f.amount, seed + i * 17);
    });
  }

  // ----- clip fades (to black) -----
  for (const c of active) {
    if (c.kind !== 'video') continue;
    const len = clipLen(c);
    const local = t - c.start;
    let a = 0;
    const fi = c.fadeIn ?? 0;
    const fo = c.fadeOut ?? 0;
    if (fi > 0 && local < fi) a = Math.max(a, 1 - local / fi);
    if (fo > 0 && local > len - fo) a = Math.max(a, (local - (len - fo)) / fo);
    if (a > 0.002) {
      ctx.fillStyle = `rgba(0,0,0,${clamp(a, 0, 1).toFixed(3)})`;
      ctx.fillRect(-W, -H, W * 3, H * 3);
    }
  }

  // ----- overlays: text + stickers -----
  for (const track of project.tracks) {
    if (track.kind === 'text') {
      for (const c of track.clips) if (c.kind === 'text') drawTextClip(ctx, c, t, W, H);
    } else if (track.kind === 'sticker') {
      for (const c of track.clips) if (c.kind === 'sticker') drawStickerClip(ctx, c, t, W, H);
    }
  }

  // ----- global effects on top -----
  if (project.effects.vignette > 0) {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.4, W / 2, H / 2, Math.max(W, H) * 0.78);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${(0.6 * project.effects.vignette).toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.fillRect(-W, -H, W * 3, H * 3);
  }
  if (project.effects.grain > 0) {
    const noise = getNoise();
    if (noise) {
      const pat = ctx.createPattern(noise, 'repeat');
      if (pat) {
        ctx.save();
        ctx.globalAlpha = project.effects.grain * 0.14;
        const seed = Math.floor(t * 24);
        ctx.translate(-(seed * 37) % 160, -(seed * 91) % 160);
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, W + 320, H + 320);
        ctx.restore();
      }
    }
  }
}

// ---------- media drawing ----------

function mediaSource(
  o: RenderOpts,
  clip: MediaClip
): { el: CanvasImageSource; w: number; h: number } | null {
  if (clip.kind === 'video') {
    const el = o.getVideo(clip);
    if (el && el.readyState >= 2 && el.videoWidth > 0) {
      return { el, w: el.videoWidth, h: el.videoHeight };
    }
    return null;
  }
  const img = o.getImage(clip.assetId);
  if (img && img.naturalWidth > 0) return { el: img, w: img.naturalWidth, h: img.naturalHeight };
  return null;
}

function drawMedia(
  ctx: CanvasRenderingContext2D,
  o: RenderOpts,
  project: Project,
  clip: MediaClip,
  alpha: number,
  xf: Xf,
  W: number,
  H: number,
  t: number
): void {
  const src = mediaSource(o, clip);
  if (!src) return;

  // camera motion + effect modifiers
  const len = clipLen(clip);
  const p = clamp((t - clip.start) / Math.max(0.05, len), 0, 1);
  const motion = computeMotion(clip.motion, p, W, H);
  const mod = computeFxMod(clip.fx, t, hashId(clip.id));
  const scale = (xf.scale ?? 1) * (clip.zoom ?? 1) * (motion?.scale ?? 1) * mod.scaleMul;
  const offX = (xf.offX ?? 0) + (clip.panX ?? 0) * W + (motion?.offX ?? 0) + mod.offX;
  const offY = (xf.offY ?? 0) + (clip.panY ?? 0) * H + (motion?.offY ?? 0) + mod.offY;
  const rotExtra = (motion?.rot ?? 0) + mod.rot;
  const blurAdd = (xf.blur ?? 0) + mod.blur;
  const a = clamp(alpha * mod.alpha * (clip.opacity ?? 1), 0, 1);
  if (a <= 0.003) return;

  const mode = project.bg.type === 'fill' ? 'cover' : 'contain';
  const useBlend: GlobalCompositeOperation = BLEND_TO_GCO[clip.blend ?? 'normal'] ?? 'source-over';

  if (hasPostFx(clip.fx) && clip.fx) {
    const sc = getScratch(W, H);
    if (sc) {
      drawWithFit(sc.ctx, o, project, clip, src.el, src.w, src.h, W, H, {
        mode,
        alpha: 1,
        offX,
        offY,
        scale,
        rotExtra,
        blur: blurAdd,
        hue: mod.hue,
      });
      ctx.save();
      ctx.globalAlpha = a;
      ctx.globalCompositeOperation = useBlend;
      compositePost(ctx, sc.canvas, W, H, t, clip.fx);
      ctx.restore();
    } else {
      drawWithFit(ctx, o, project, clip, src.el, src.w, src.h, W, H, {
        mode,
        alpha: a,
        offX,
        offY,
        scale,
        rotExtra,
        blur: blurAdd,
        hue: mod.hue,
        composite: useBlend,
      });
    }
  } else {
    drawWithFit(ctx, o, project, clip, src.el, src.w, src.h, W, H, {
      mode,
      alpha: a,
      offX,
      offY,
      scale,
      rotExtra,
      blur: blurAdd,
      hue: mod.hue,
      composite: useBlend,
    });
  }

  if (mod.flash > 0.004) {
    ctx.save();
    ctx.globalAlpha = clamp(mod.flash, 0, 1);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-W, -H, W * 3, H * 3);
    ctx.restore();
  }
  if (mod.dark > 0.004) {
    ctx.save();
    ctx.globalAlpha = clamp(mod.dark, 0, 1);
    ctx.fillStyle = '#000000';
    ctx.fillRect(-W, -H, W * 3, H * 3);
    ctx.restore();
  }
}

interface FitOpts extends Xf {
  mode: 'cover' | 'contain';
  blurPx?: number;
  dim?: number;
  scaleMul?: number;
  filterOverride?: string;
  composite?: GlobalCompositeOperation;
}

function drawWithFit(
  ctx: CanvasRenderingContext2D,
  o: RenderOpts,
  project: Project,
  clip: MediaClip,
  srcEl: CanvasImageSource,
  sw: number,
  sh: number,
  W: number,
  H: number,
  opts: FitOpts
): void {
  const tr = clip.transform ?? { rotate: 0 as const, flipH: false, flipV: false };
  const rot = tr.rotate;
  const swap = rot === 90 || rot === 270;
  const fw = swap ? sh : sw;
  const fh = swap ? sw : sh;

  let scale = opts.mode === 'cover' ? Math.max(W / fw, H / fh) : Math.min(W / fw, H / fh);
  scale *= opts.scaleMul ?? 1;

  const alpha = clamp(opts.alpha ?? 1, 0, 1);
  if (alpha <= 0.003) return;

  ctx.save();

  // wipes / iris (canvas space, before transforms)
  if (opts.clipW !== undefined && opts.clipW < 1) {
    ctx.beginPath();
    ctx.rect(-W, -H, W * (1 + clamp(opts.clipW, 0, 1)), H * 3);
    ctx.clip();
  }
  if (opts.clipCircle !== undefined && opts.clipCircle < 1) {
    const r = clamp(opts.clipCircle, 0, 1) * Math.hypot(W, H) * 0.62;
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, Math.max(0.5, r), 0, Math.PI * 2);
    ctx.clip();
  }

  // filter
  let filter = '';
  if ((opts.blurPx && opts.blurPx > 0.2) || (opts.blur && opts.blur > 0.2)) {
    const b = (opts.blurPx ?? 0) + (opts.blur ?? 0);
    if (b > 0.2 && supportsFilter) filter += `blur(${b.toFixed(1)}px) `;
  }
  if (opts.filterOverride && supportsFilter) filter += opts.filterOverride;
  else if (clip.filter && supportsFilter) {
    if (clip.filter.preset !== 'none' || Object.keys(clip.filter.params ?? {}).length > 0) {
      const params = resolveFilterParams(clip.filter.preset, clip.filter.intensity, clip.filter.params);
      const css = filterCssString(params);
      if (css) filter += css;
    }
  }
  if (opts.hue && Math.abs(opts.hue) > 0.5 && supportsFilter) {
    filter += `hue-rotate(${(opts.hue % 360).toFixed(1)}deg) `;
  }
  ctx.filter = filter || 'none';

  ctx.globalAlpha = alpha;
  if (opts.composite && opts.composite !== 'source-over') ctx.globalCompositeOperation = opts.composite;
  ctx.translate(W / 2 + (opts.offX ?? 0), H / 2 + (opts.offY ?? 0));
  ctx.rotate(((rot + (opts.rotExtra ?? 0)) * Math.PI) / 180);
  const sxx = (tr.flipH ? -1 : 1) * (opts.scale ?? 1);
  const syy = (tr.flipV ? -1 : 1) * (opts.scale ?? 1);
  ctx.scale(sxx, syy);
  const dw = sw * scale;
  const dh = sh * scale;
  try {
    ctx.drawImage(srcEl, -dw / 2, -dh / 2, dw, dh);
  } catch {
    /* frame not drawable yet */
  }
  ctx.restore();

  if (opts.dim && opts.dim > 0) {
    ctx.save();
    ctx.globalAlpha = clamp(opts.dim * alpha, 0, 1);
    ctx.fillStyle = '#000000';
    ctx.fillRect(-W, -H, W * 3, H * 3);
    ctx.restore();
  }
}

function drawTransitionPair(
  ctx: CanvasRenderingContext2D,
  o: RenderOpts,
  project: Project,
  a: MediaClip,
  b: MediaClip,
  type: string,
  p: number,
  W: number,
  H: number,
  t: number
): void {
  switch (type) {
    case 'fade':
      drawMedia(ctx, o, project, a, 1 - p, {}, W, H, t);
      drawMedia(ctx, o, project, b, p, {}, W, H, t);
      break;
    case 'white': {
      if (p < 0.5) {
        drawMedia(ctx, o, project, a, 1, {}, W, H, t);
        whiteFlash(ctx, p * 2, W, H);
      } else {
        drawMedia(ctx, o, project, b, 1, {}, W, H, t);
        whiteFlash(ctx, (1 - p) * 2, W, H);
      }
      break;
    }
    case 'slide':
      drawMedia(ctx, o, project, a, 1, { offX: -p * W }, W, H, t);
      drawMedia(ctx, o, project, b, 1, { offX: (1 - p) * W }, W, H, t);
      break;
    case 'zoom':
      drawMedia(ctx, o, project, a, 1 - p, { scale: 1 + 0.35 * p }, W, H, t);
      drawMedia(ctx, o, project, b, p, { scale: 0.65 + 0.35 * p }, W, H, t);
      break;
    case 'wipe':
      drawMedia(ctx, o, project, a, 1, {}, W, H, t);
      drawMedia(ctx, o, project, b, 1, { clipW: p }, W, H, t);
      break;
    case 'blur':
      drawMedia(ctx, o, project, a, 1, { blur: p * 12 }, W, H, t);
      drawMedia(ctx, o, project, b, Math.max(0.001, p), { blur: (1 - p) * 12 }, W, H, t);
      break;
    case 'circle':
      drawMedia(ctx, o, project, a, 1, {}, W, H, t);
      drawMedia(ctx, o, project, b, 1, { clipCircle: p }, W, H, t);
      break;
    case 'spin':
      drawMedia(ctx, o, project, a, 1 - p, { scale: 1 + 0.4 * p, rotExtra: 14 * p }, W, H, t);
      drawMedia(ctx, o, project, b, p, { scale: 0.6 + 0.4 * p, rotExtra: -14 * (1 - p) }, W, H, t);
      break;
    case 'bounce': {
      const e = easeOutBack(p);
      drawMedia(ctx, o, project, a, 1 - p * 0.5, {}, W, H, t);
      drawMedia(ctx, o, project, b, Math.min(1, p * 2.2), { scale: Math.max(0.05, e) }, W, H, t);
      break;
    }
    case 'glitch': {
      const f = Math.floor(t * 16);
      const jx = (rnd(f, 3) - 0.5) * W * 0.05 * (1 - Math.abs(p - 0.5) * 2);
      drawMedia(ctx, o, project, a, 1 - p * 0.3, { offX: -jx }, W, H, t);
      drawMedia(ctx, o, project, b, Math.min(1, p * 1.4), { offX: jx, offY: (rnd(f, 5) - 0.5) * H * 0.01 }, W, H, t);
      // white glitch bands
      ctx.save();
      ctx.globalAlpha = 0.25 * (1 - Math.abs(p - 0.5) * 2);
      ctx.fillStyle = '#ffffff';
      const bandY = rnd(f, 9) * H;
      ctx.fillRect(0, bandY, W, H * 0.03);
      ctx.fillRect(0, rnd(f, 11) * H, W, H * 0.015);
      ctx.restore();
      break;
    }
    default:
      drawMedia(ctx, o, project, a, 1 - p, {}, W, H, t);
      drawMedia(ctx, o, project, b, p, {}, W, H, t);
  }
}

function whiteFlash(ctx: CanvasRenderingContext2D, a: number, W: number, H: number): void {
  ctx.save();
  ctx.globalAlpha = clamp(a, 0, 1);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(-W, -H, W * 3, H * 3);
  ctx.restore();
}

// ---------- text ----------

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    if (raw.trim() === '') {
      out.push('');
      continue;
    }
    const words = raw.split(' ');
    let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxW && line) {
        out.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    out.push(line);
  }
  return out;
}

function drawTextClip(ctx: CanvasRenderingContext2D, clip: TextClip, t: number, W: number, H: number): void {
  const local = t - clip.start;
  const len = clip.len;
  if (local < -0.001 || local > len + 0.001) return;

  let alpha = 1;
  let dx = 0;
  let dy = 0;
  let sc = 1;
  let rot = 0;
  let charLimit = -1;
  let glitchRgb = 0; // amount of rgb-split for the glitch anim

  const inDur = Math.min(0.6, len * 0.45);
  const outDur = Math.min(0.4, len * 0.35);
  if (clip.anim !== 'none') {
    if (local < inDur) {
      const p = clamp(local / Math.max(0.001, inDur), 0, 1);
      const e = easeOut(p);
      switch (clip.anim) {
        case 'fade':
          alpha = e;
          break;
        case 'rise':
          alpha = e;
          dy = (1 - e) * H * 0.06;
          break;
        case 'pop':
          alpha = Math.min(1, e * 1.4);
          sc = 0.55 + 0.45 * e + Math.sin(e * Math.PI) * 0.08;
          break;
        case 'bounce': {
          const eb = easeOutBack(p);
          alpha = Math.min(1, p * 3);
          sc = 0.3 + 0.7 * eb;
          break;
        }
        case 'swing':
          alpha = Math.min(1, p * 2.5);
          rot = Math.sin(p * Math.PI * 4.5) * 16 * (1 - p);
          break;
        case 'roll':
          alpha = e;
          dy = (1 - e) * H * 0.1;
          rot = -(1 - e) * 22;
          break;
        case 'slide':
          alpha = e;
          dx = -(1 - e) * W * 0.3;
          break;
        case 'type': {
          charLimit = Math.floor(clip.text.length * e);
          break;
        }
        case 'glitch': {
          const gd = Math.min(0.7, inDur * 1.8);
          if (local < gd) {
            const gp = local / gd;
            const f = Math.floor(t * 20);
            glitchRgb = (1 - gp) * (0.5 + 0.5 * rnd(f, 13));
            dx = (rnd(f, 3) - 0.5) * W * 0.05 * (1 - gp);
            alpha = 1;
          }
          break;
        }
        default:
          break;
      }
    }
    if (local > len - outDur && clip.anim !== 'type') {
      alpha *= clamp((len - local) / Math.max(0.001, outDur), 0, 1);
    }
  }
  alpha *= clamp(clip.style.opacity ?? 1, 0, 1);
  if (alpha <= 0.004) return;

  const st = clip.style;
  const px = Math.max(6, (st.size / 100) * H);
  const family = fontCss(st.font);
  rot += st.rotation ?? 0;
  ctx.save();
  ctx.font = `${st.italic ? 'italic ' : ''}${st.bold ? '700' : '400'} ${px}px ${family}`;
  ctx.textBaseline = 'middle';
  if ((st.letterSpacing ?? 0) > 0.001) {
    try {
      (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${(px * (st.letterSpacing ?? 0) * 0.25).toFixed(2)}px`;
    } catch {
      /* older engines: skip spacing */
    }
  }

  let text = clip.text;
  if (charLimit >= 0) text = text.slice(0, charLimit);

  const maxW = W * 0.92;
  const lines = wrapLines(ctx, text, maxW);
  const lineH = px * clamp(st.lineHeight ?? 1.28, 1, 2.2);
  const blockH = lines.length * lineH;
  const widest = lines.reduce((m, l) => Math.max(m, ctx.measureText(l || ' ').width), px);
  const cx = (clip.x * 0.5 + 0.5) * W + dx;
  const cy = (clip.y * 0.5 + 0.5) * H + dy;
  const y0 = cy - blockH / 2 + lineH / 2;

  if (sc !== 1 || rot !== 0) {
    ctx.translate(cx, cy);
    if (sc !== 1) ctx.scale(sc, sc);
    if (rot !== 0) ctx.rotate((rot * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }

  ctx.globalAlpha = alpha;

  // background
  if (st.bg === 'solid') {
    const padX = px * 0.45;
    const padY = px * 0.3;
    ctx.fillStyle = st.bgColor;
    rr(ctx, cx - widest / 2 - padX, cy - blockH / 2 - padY, widest + padX * 2, blockH + padY * 2, px * 0.22);
    ctx.fill();
  }

  const anchorX = (align: string): number => {
    if (align === 'left') return cx - widest / 2;
    if (align === 'right') return cx + widest / 2;
    return cx;
  };

  const drawBlock = (offX: number, colorOverride: string | null, comp: GlobalCompositeOperation, aMul: number): void => {
    if (comp !== 'source-over') ctx.save();
    ctx.globalCompositeOperation = comp;
    ctx.globalAlpha = alpha * aMul;
    ctx.textAlign = st.align;
    const ax = anchorX(st.align);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      const y = y0 + i * lineH;
      let x = ax;
      if (st.align === 'left') x = ax;
      else if (st.align === 'right') x = ax;
      else x = cx;
      if (colorOverride) {
        ctx.fillStyle = colorOverride;
        ctx.fillText(line, x + offX, y);
      } else {
        if (st.shadow) {
          ctx.shadowColor = 'rgba(0,0,0,0.55)';
          ctx.shadowBlur = px * 0.16;
          ctx.shadowOffsetY = px * 0.07;
        }
        if (st.outline) {
          ctx.lineWidth = Math.max(1.5, px * 0.09);
          ctx.strokeStyle = 'rgba(0,0,0,0.85)';
          ctx.lineJoin = 'round';
          ctx.strokeText(line, x + offX, y);
        }
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.fillStyle = st.color;
        ctx.fillText(line, x + offX, y);
      }
    }
    if (comp !== 'source-over') ctx.restore();
  };

  if (glitchRgb > 0.02) {
    const j = glitchRgb * px * 0.22;
    drawBlock(-j, '#ff2d78', 'lighter', 0.85);
    drawBlock(j, '#2de2ff', 'lighter', 0.85);
    drawBlock(dx * 0, null, 'source-over', 1);
  } else {
    // per-line box backgrounds
    if (st.bg === 'box') {
      ctx.textAlign = st.align;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const y = y0 + i * lineH;
        const lineW = ctx.measureText(line).width;
        const padX = px * 0.3;
        const padY = px * 0.18;
        let bx = cx - lineW / 2;
        if (st.align === 'left') bx = cx - widest / 2;
        if (st.align === 'right') bx = cx + widest / 2 - lineW;
        ctx.fillStyle = st.bgColor;
        rr(ctx, bx - padX, y - lineH / 2 + (lineH - px * 1.1) / 2, lineW + padX * 2, px * 1.1 + padY, px * 0.2);
        ctx.fill();
      }
    }
    drawBlock(0, null, 'source-over', 1);
  }
  ctx.restore();
}

// ---------- stickers ----------

function drawStickerClip(ctx: CanvasRenderingContext2D, clip: StickerClip, t: number, W: number, H: number): void {
  const local = t - clip.start;
  if (local < -0.001 || local > clip.len + 0.001) return;
  let alpha = 1;
  const inDur = Math.min(0.35, clip.len * 0.3);
  if (local < inDur) alpha = easeOut(clamp(local / Math.max(0.001, inDur), 0, 1));
  const outDur = Math.min(0.3, clip.len * 0.3);
  if (local > clip.len - outDur) alpha *= clamp((clip.len - local) / Math.max(0.001, outDur), 0, 1);
  alpha *= clamp(clip.opacity ?? 1, 0, 1);
  if (alpha <= 0.004) return;

  const px = Math.max(8, (clip.size / 100) * H);
  let x = (clip.x * 0.5 + 0.5) * W;
  let y = (clip.y * 0.5 + 0.5) * H;
  let rot = clip.rotation;
  let scaleMul = 1;
  const anim = clip.anim ?? 'none';

  switch (anim) {
    case 'bounce':
      y -= Math.abs(Math.sin(t * 4.2)) * px * 0.3;
      break;
    case 'pulse':
      scaleMul = 1 + 0.13 * Math.sin(t * 5);
      break;
    case 'spin':
      rot += t * 140;
      break;
    case 'float':
      y += Math.sin(t * 1.5) * px * 0.16;
      x += Math.cos(t * 0.8) * px * 0.08;
      rot += Math.sin(t * 0.9) * 10;
      break;
    case 'shake': {
      const f = Math.floor(t * 18);
      x += (rnd(f, 7) - 0.5) * px * 0.24;
      y += (rnd(f, 13) - 0.5) * px * 0.24;
      break;
    }
    default:
      break;
  }

  const pop = local < inDur ? 0.6 + 0.4 * easeOut(clamp(local / Math.max(0.001, inDur), 0, 1)) : 1;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.rotate((rot * Math.PI) / 180);
  const s = pop * scaleMul;
  ctx.scale(s, s);
  ctx.font = `${px}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(clip.emoji, 0, px * 0.06);
  ctx.restore();
}