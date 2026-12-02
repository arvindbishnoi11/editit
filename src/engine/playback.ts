import { engine } from './media';
import { renderFrame } from './render';
import { clamp, projectDuration } from '../lib/helpers';
import { resolveRatio } from '../lib/constants';

type TimeCb = (t: number) => void;

/**
 * Master clock. Drives engine.sync + renderFrame on every animation frame
 * and notifies DOM subscribers (playhead, timecodes) without React re-renders.
 */
class Playback {
  time = 0;
  playing = false;
  loop = false;
  onPlayingChange: ((playing: boolean) => void) | null = null;

  private raf = 0;
  private last = 0;
  private canvas: HTMLCanvasElement | null = null;
  private cbs = new Set<TimeCb>();

  duration(): number {
    return projectDuration(engine.project);
  }

  attachCanvas(c: HTMLCanvasElement | null): void {
    this.canvas = c;
    this.renderOnce();
  }

  onTime(cb: TimeCb): () => void {
    this.cbs.add(cb);
    return () => this.cbs.delete(cb);
  }

  private emit(): void {
    for (const cb of this.cbs) {
      try {
        cb(this.time);
      } catch {
        /* ignore subscriber errors */
      }
    }
  }

  renderOnce(): void {
    const c = this.canvas;
    const p = engine.project;
    if (!c || !p) return;
    try {
      const base = resolveRatio(p.ratio, p.origW, p.origH);
      let targetW: number | undefined;
      let targetH: number | undefined;
      const cw = c.clientWidth || base.w;
      const ch = c.clientHeight || base.h;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const scale = Math.min((cw * dpr) / base.w, (ch * dpr) / base.h, 1);
      if (scale > 0.05 && scale < 0.995) {
        targetW = Math.max(2, Math.round(base.w * scale));
        targetH = Math.max(2, Math.round(base.h * scale));
      }
      renderFrame({
        canvas: c,
        project: p,
        t: this.time,
        targetW,
        targetH,
        getVideo: (clip) => engine.elementFor(clip) as HTMLVideoElement | null,
        getImage: (id) => engine.imageFor(id),
        getAsset: (id) => engine.getAsset(id),
      });
    } catch {
      /* rendering is best-effort */
    }
  }

  play(): void {
    if (this.playing) return;
    const d = this.duration();
    if (d <= 0.01) return;
    if (this.time >= d - 0.02) this.time = 0;
    engine.resume();
    this.playing = true;
    this.last = performance.now();
    this.onPlayingChange?.(true);
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.tick);
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    engine.sync(this.time, false);
    this.onPlayingChange?.(false);
    this.emit();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(t: number): void {
    const d = this.duration();
    this.time = clamp(t, 0, Math.max(0, d));
    if (this.playing) this.last = performance.now();
    engine.sync(this.time, this.playing);
    this.renderOnce();
    this.emit();
  }

  setTimeSilent(t: number): void {
    this.time = clamp(t, 0, Math.max(0, this.duration()));
    engine.sync(this.time, false);
    this.renderOnce();
    this.emit();
  }

  setLoop(v: boolean): void {
    this.loop = v;
  }

  reset(): void {
    this.pause();
    this.time = 0;
    this.renderOnce();
    this.emit();
  }

  private tick = (now: number): void => {
    if (!this.playing) return;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;
    const d = this.duration();
    if (this.time >= d) {
      if (this.loop && d > 0.05) {
        this.time = 0;
      } else {
        this.time = d;
        this.playing = false;
        engine.sync(this.time, false);
        this.onPlayingChange?.(false);
        this.renderOnce();
        this.emit();
        return;
      }
    }
    engine.sync(this.time, true);
    this.renderOnce();
    this.emit();
    this.raf = requestAnimationFrame(this.tick);
  };
}

export const playback = new Playback();