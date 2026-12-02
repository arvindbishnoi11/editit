/* Live animated effect previews — tiny canvases that loop like GIFs, drawn with
 * the SAME deterministic fx engine used by the renderer, so the preview always
 * matches what the effect does on the real timeline.
 *
 * A single shared rAF ticker drives every mounted preview (~30fps), and each
 * preview pauses itself when scrolled out of view (IntersectionObserver).
 */
import { useEffect, useRef } from 'react';
import { compositePost, computeFxMod, computeMotion, drawFxOverlay, easeOutBack, rnd } from '../../engine/fx';
import { VIDEO_FX } from '../../lib/constants';

export type DrawFn = (ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => void;

// ---------- shared ticker ----------

const subs = new Set<() => void>();
let raf = 0;
let last = 0;

function tick(now: number): void {
  if (subs.size === 0) {
    raf = 0;
    return;
  }
  raf = requestAnimationFrame(tick);
  if (now - last < 33) return; // ~30fps cap
  last = now;
  const t = now / 1000;
  for (const s of subs) {
    try {
      s();
    } catch {
      /* a broken preview must not kill the ticker */
    }
  }
}

function ensureTicker(): void {
  if (!raf) {
    last = 0;
    raf = requestAnimationFrame(tick);
  }
}

// ---------- component ----------

export function PreviewCanvas({
  draw,
  w,
  h,
  className,
}: {
  draw: DrawFn;
  w: number;
  h: number;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = Math.max(2, Math.round(w * dpr));
    c.height = Math.max(2, Math.round(h * dpr));
    const ctx = c.getContext('2d');
    if (!ctx) return;
    let visible = true;
    const io = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true;
      },
      { rootMargin: '60px' }
    );
    io.observe(c);
    const cb = () => {
      if (!visible) return;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      try {
        drawRef.current(ctx, w, h, performance.now() / 1000);
      } catch {
        /* ignore frame errors */
      }
      ctx.restore();
    };
    subs.add(cb);
    ensureTicker();
    cb();
    return () => {
      subs.delete(cb);
      io.disconnect();
    };
  }, [w, h]);

  return <canvas ref={ref} className={className} style={{ width: w, height: h, display: 'block' }} />;
}

// ---------- sample "footage" scene ----------

function drawScene(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, hue = 0): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, `hsl(${(205 + hue + Math.sin(t * 0.5) * 14) % 360} 72% 52%)`);
  g.addColorStop(1, `hsl(${(285 + hue) % 360} 58% 26%)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // moving "subject"
  const x = w * (0.5 + 0.28 * Math.sin(t * 0.9 + hue));
  const y = h * (0.42 + 0.14 * Math.cos(t * 1.25 + hue));
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.beginPath();
  ctx.arc(x, y, Math.min(w, h) * 0.14, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(0, h * 0.8, w, h * 0.2);
}

interface Xf {
  alpha?: number;
  offX?: number;
  offY?: number;
  scale?: number;
  rot?: number;
  blur?: number;
  clipW?: number;
  clipCircle?: number;
  hue?: number;
}

function withXf(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  xf: Xf,
  fn: () => void
): void {
  ctx.save();
  if (xf.clipW !== undefined && xf.clipW < 1) {
    ctx.beginPath();
    ctx.rect(0, 0, w * Math.max(0, xf.clipW), h);
    ctx.clip();
  }
  if (xf.clipCircle !== undefined && xf.clipCircle < 1) {
    const r = Math.max(0.5, xf.clipCircle * Math.hypot(w, h) * 0.62);
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2);
    ctx.clip();
  }
  const supportsFilter = 'filter' in ctx;
  if (supportsFilter && ((xf.blur && xf.blur > 0.2) || (xf.hue && Math.abs(xf.hue) > 0.5))) {
    let f = '';
    if (xf.blur && xf.blur > 0.2) f += `blur(${xf.blur.toFixed(1)}px) `;
    if (xf.hue && Math.abs(xf.hue) > 0.5) f += `hue-rotate(${xf.hue.toFixed(0)}deg) `;
    (ctx as CanvasRenderingContext2D & { filter: string }).filter = f;
  }
  ctx.globalAlpha = Math.max(0, Math.min(1, xf.alpha ?? 1));
  ctx.translate(w / 2 + (xf.offX ?? 0), h / 2 + (xf.offY ?? 0));
  if (xf.rot) ctx.rotate((xf.rot * Math.PI) / 180);
  const s = xf.scale ?? 1;
  ctx.scale(s, s);
  ctx.translate(-w / 2, -h / 2);
  fn();
  ctx.restore();
}

// ---------- per-family preview draws ----------

let pScratch: { c: HTMLCanvasElement; w: number; h: number } | null = null;
function previewScratch(w: number, h: number): HTMLCanvasElement | null {
  if (!pScratch || pScratch.w !== w || pScratch.h !== h) {
    try {
      const c = document.createElement('canvas');
      c.width = Math.max(2, w);
      c.height = Math.max(2, h);
      pScratch = { c, w, h };
    } catch {
      return null;
    }
  }
  return pScratch.c;
}

const FX_KIND = new Map(VIDEO_FX.map((f) => [f.key, f.kind]));

/** preview for a per-clip video effect (post / mod / particle) */
export function fxPreviewDraw(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, key: string): void {
  const kind = FX_KIND.get(key) ?? 'particle';
  const amount = 0.9;
  if (kind === 'particle') {
    drawScene(ctx, w, h, t);
    drawFxOverlay(ctx, w, h, t, key, amount, 11);
    return;
  }
  if (kind === 'mod') {
    const m = computeFxMod([{ key, amount }], t, 11);
    const k = w / 720;
    withXf(
      ctx,
      w,
      h,
      {
        scale: m.scaleMul,
        rot: m.rot,
        offX: m.offX * k,
        offY: m.offY * k,
        hue: m.hue,
        blur: m.blur * 0.4,
      },
      () => drawScene(ctx, w, h, t)
    );
    if (m.flash > 0.01) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, m.flash);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
    if (m.dark > 0.01) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, m.dark);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
    return;
  }
  // post-processing: render the scene offscreen, then composite with the real engine
  const scr = previewScratch(Math.round(w), Math.round(h));
  if (!scr) {
    drawScene(ctx, w, h, t);
    return;
  }
  const sctx = scr.getContext('2d');
  if (!sctx) return;
  sctx.clearRect(0, 0, w, h);
  drawScene(sctx, w, h, t);
  compositePost(ctx, scr, w, h, t, [{ key, amount }]);
}

/** preview for a camera motion */
export function motionPreviewDraw(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, type: string): void {
  if (type === 'none') {
    drawScene(ctx, w, h, t * 0.4);
    return;
  }
  const p = (t % 3) / 3;
  const m = computeMotion(type as Parameters<typeof computeMotion>[0], p, w, h);
  if (!m) {
    drawScene(ctx, w, h, t);
    return;
  }
  withXf(ctx, w, h, { scale: m.scale, offX: m.offX, offY: m.offY, rot: m.rot }, () =>
    drawScene(ctx, w * 1.3, h * 1.3, t * 0.6)
  );
}

/** preview for a transition between two clips */
export function transitionPreviewDraw(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, type: string): void {
  const period = 2.6;
  const cycle = Math.floor(t / period);
  const tt = t % period;
  const swap = cycle % 2 === 1; // alternate direction each loop
  const A = (c: CanvasRenderingContext2D, x: Xf) => withXf(c, w, h, x, () => drawScene(c, w, h, t, swap ? 150 : 0));
  const B = (c: CanvasRenderingContext2D, x: Xf) => withXf(c, w, h, x, () => drawScene(c, w, h, t, swap ? 0 : 150));
  const drawA = swap ? B : A;
  const drawB = swap ? A : B;

  if (type === 'none') {
    // hard cut: two clips side by side
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w / 2, h);
    ctx.clip();
    drawScene(ctx, w, h, t, 0);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect(w / 2, 0, w / 2, h);
    ctx.clip();
    drawScene(ctx, w, h, t, 150);
    ctx.restore();
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fillRect(w / 2 - 0.5, 0, 1, h);
    return;
  }
  const trStart = 0.9;
  const trDur = 0.8;
  if (tt < trStart) {
    drawA(ctx, {});
    return;
  }
  if (tt > trStart + trDur) {
    drawB(ctx, {});
    return;
  }
  const p = (tt - trStart) / trDur;
  const e = p * p * (3 - 2 * p);
  switch (type) {
    case 'fade':
      drawA(ctx, {});
      drawB(ctx, { alpha: e });
      break;
    case 'white': {
      if (p < 0.5) {
        drawA(ctx, {});
        flash(ctx, w, h, p * 2);
      } else {
        drawB(ctx, {});
        flash(ctx, w, h, (1 - p) * 2);
      }
      break;
    }
    case 'slide':
      drawA(ctx, { offX: -e * w });
      drawB(ctx, { offX: (1 - e) * w });
      break;
    case 'zoom':
      drawA(ctx, { scale: 1 + 0.35 * e, alpha: 1 - e });
      drawB(ctx, { scale: 0.65 + 0.35 * e, alpha: e });
      break;
    case 'wipe':
      drawA(ctx, {});
      drawB(ctx, { clipW: e });
      break;
    case 'blur':
      drawA(ctx, { blur: e * 6 });
      drawB(ctx, { blur: (1 - e) * 6, alpha: Math.max(0.001, e) });
      break;
    case 'circle':
      drawA(ctx, {});
      drawB(ctx, { clipCircle: e });
      break;
    case 'spin':
      drawA(ctx, { scale: 1 + 0.4 * e, rot: 14 * e, alpha: 1 - e });
      drawB(ctx, { scale: 0.6 + 0.4 * e, rot: -14 * (1 - e), alpha: e });
      break;
    case 'bounce': {
      const eb = easeOutBack(p);
      drawA(ctx, { alpha: 1 - e * 0.5 });
      drawB(ctx, { scale: Math.max(0.05, eb), alpha: Math.min(1, p * 2.2) });
      break;
    }
    case 'glitch': {
      const f = Math.floor(t * 16);
      const jx = (rnd(f, 3) - 0.5) * w * 0.12 * (1 - Math.abs(p - 0.5) * 2);
      drawA(ctx, { offX: -jx });
      withXf(ctx, w, h, { offX: jx }, () => {
        // slice-jittered reveal
        const slices = 5;
        for (let i = 0; i < slices; i++) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, (i / slices) * h, w, h / slices + 1);
          ctx.clip();
          const j = (rnd(f, i + 5) - 0.5) * w * 0.1 * (1 - Math.abs(p - 0.5) * 2);
          drawB(ctx, { offX: j, alpha: Math.min(1, p * 1.5) });
          ctx.restore();
        }
      });
      break;
    }
    default:
      drawA(ctx, {});
      drawB(ctx, { alpha: e });
  }
}

function flash(ctx: CanvasRenderingContext2D, w: number, h: number, a: number): void {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, a));
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** preview for a text animation */
export function textAnimPreviewDraw(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, anim: string): void {
  const word = 'EDIT';
  const px = h * 0.34;
  const cyc = 2.2;
  const tt = t % cyc;
  const inDur = 0.7;
  const p = anim === 'none' ? 1 : Math.min(1, tt / inDur);
  const e = 1 - (1 - p) * (1 - p);
  let alpha = 1;
  let dx = 0;
  let dy = 0;
  let sc = 1;
  let rot = 0;
  let chars = -1;
  let glitch = 0;
  switch (anim) {
    case 'fade':
      alpha = e;
      break;
    case 'rise':
      alpha = e;
      dy = (1 - e) * h * 0.3;
      break;
    case 'pop':
      alpha = Math.min(1, e * 1.4);
      sc = 0.55 + 0.45 * e + Math.sin(e * Math.PI) * 0.1;
      break;
    case 'bounce':
      alpha = Math.min(1, p * 3);
      sc = 0.3 + 0.7 * easeOutBack(p);
      break;
    case 'swing':
      alpha = Math.min(1, p * 2.5);
      rot = Math.sin(p * Math.PI * 4.5) * 16 * (1 - p);
      break;
    case 'roll':
      alpha = e;
      dy = (1 - e) * h * 0.35;
      rot = -(1 - e) * 22;
      break;
    case 'slide':
      alpha = e;
      dx = -(1 - e) * w * 0.45;
      break;
    case 'type':
      chars = Math.max(0, Math.floor(word.length * e));
      break;
    case 'glitch': {
      const gd = 0.7;
      if (tt < gd) {
        const gp = tt / gd;
        const f = Math.floor(t * 18);
        glitch = (1 - gp) * (0.5 + 0.5 * rnd(f, 13));
        dx = (rnd(f, 3) - 0.5) * w * 0.1 * (1 - gp);
      }
      break;
    }
    default:
      break;
  }
  if (alpha <= 0.01) return;
  const text = chars >= 0 ? word.slice(0, chars) : word;
  const cx = w / 2 + dx;
  const cy = h / 2 + dy;
  ctx.save();
  ctx.translate(cx, cy);
  if (sc !== 1) ctx.scale(sc, sc);
  if (rot !== 0) ctx.rotate((rot * Math.PI) / 180);
  ctx.font = `700 ${px}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = alpha;
  if (glitch > 0.02) {
    const j = glitch * px * 0.25;
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = '#ff2d78';
    ctx.fillText(text, -j, 0);
    ctx.fillStyle = '#2de2ff';
    ctx.fillText(text, j, 0);
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = px * 0.2;
  ctx.fillStyle = '#fff';
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

/** preview for a sticker animation */
export function stickerAnimPreviewDraw(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, anim: string): void {
  const px = h * 0.52;
  let x = w / 2;
  let y = h / 2;
  let rot = 0;
  let sc = 1;
  switch (anim) {
    case 'bounce':
      y -= Math.abs(Math.sin(t * 4.2)) * px * 0.3;
      break;
    case 'pulse':
      sc = 1 + 0.14 * Math.sin(t * 5);
      break;
    case 'spin':
      rot = t * 140;
      break;
    case 'float':
      y += Math.sin(t * 1.5) * px * 0.16;
      x += Math.cos(t * 0.8) * px * 0.1;
      rot = Math.sin(t * 0.9) * 10;
      break;
    case 'shake': {
      const f = Math.floor(t * 18);
      x += (rnd(f, 7) - 0.5) * px * 0.26;
      y += (rnd(f, 13) - 0.5) * px * 0.26;
      break;
    }
    default:
      break;
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.scale(sc, sc);
  ctx.font = `${px}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('🎉', 0, px * 0.06);
  ctx.restore();
}

/** preview for a voice effect (animated waveform) */
export function voiceFxPreviewDraw(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, fx: string): void {
  const n = 12;
  const bw = w / (n + 2);
  const bar = (i: number, offX: number, alpha: number, color: string, quant = false) => {
    let v = Math.abs(Math.sin(t * 3.1 + i * 0.75)) * 0.72 + 0.12;
    if (quant) v = Math.round(v * 3) / 3;
    const bh = Math.max(1.5, v * (h - 6));
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha;
    ctx.fillRect(offX + i * (bw + 1), (h - bh) / 2, Math.max(1, bw - 1), bh);
  };
  ctx.save();
  if (fx === 'echo') {
    for (let i = 0; i < n; i++) bar(i, bw * 1.6, 0.22, '#0fa2ff');
    for (let i = 0; i < n; i++) bar(i, bw * 0.8, 0.4, '#19e5a0');
    for (let i = 0; i < n; i++) bar(i, 0, 1, '#19e5a0');
  } else if (fx === 'space') {
    for (let i = 0; i < n; i++) {
      bar(i, 0, 0.95, '#0fa2ff');
      // shimmering reflection below
      const v = Math.abs(Math.sin(t * 3.1 + i * 0.75)) * 0.72 + 0.12;
      const bh = Math.max(1, v * (h - 6) * 0.4);
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = '#7cf5d5';
      ctx.fillRect(i * (bw + 1), h - bh - 1, Math.max(1, bw - 1), bh);
    }
  } else if (fx === 'robot') {
    for (let i = 0; i < n; i++) bar(i, 0, 1, '#b388ff', true);
    // scanline
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = '#fff';
    const sy = ((t * 40) % h) | 0;
    ctx.fillRect(0, sy, w, 1);
  } else {
    for (let i = 0; i < n; i++) bar(i, 0, 1, '#8a93a6');
  }
  ctx.restore();
}