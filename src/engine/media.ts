import type { Asset, AudioClip, Clip, MediaClip, Project, VoiceFx } from '../lib/types';
import { clamp, clipLen, fadeFactor, uid } from '../lib/helpers';
import { getBlob, getAssets } from '../lib/db';

type AnyMediaEl = HTMLVideoElement | HTMLAudioElement;

/**
 * Owns every hidden <video>/<audio> element, the WebAudio graph and the
 * decoded asset registry. The renderer and the exporter both drive sync().
 */
export class MediaEngine {
  project: Project | null = null;
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  private monitor: GainNode | null = null;
  /** fired when a media element becomes drawable or finishes a seek — repaint the preview */
  onMediaEvent: (() => void) | null = null;

  private assets = new Map<string, Asset>();
  private urls = new Map<string, string>();
  private els = new Map<string, AnyMediaEl>(); // clipId -> element
  private gains = new Map<AnyMediaEl, GainNode>();
  private wired = new Set<AnyMediaEl>();
  private images = new Map<string, HTMLImageElement>();
  private exportDest: MediaStreamAudioDestinationNode | null = null;
  /** per-clip voice-FX chains sitting between the clip gain and master */
  private fxChains = new Map<string, AudioNode[]>();
  private fxOscillators = new Map<string, OscillatorNode>();
  private voiceApplied = new Map<string, VoiceFx>();
  /** per-element EQ shelves (bass/treble), inserted right after the media source */
  private eqLow = new Map<AnyMediaEl, BiquadFilterNode>();
  private eqHigh = new Map<AnyMediaEl, BiquadFilterNode>();
  private eqApplied = new Map<string, { bass: number; treble: number }>();

  ensureContext(): AudioContext | null {
    if (!this.ctx) {
      try {
        const AC: typeof AudioContext =
          window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AC) return null;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.monitor = this.ctx.createGain();
        this.master.connect(this.monitor);
        this.monitor.connect(this.ctx.destination);
        this.master.gain.value = 1;
      } catch {
        return null;
      }
    }
    return this.ctx;
  }

  resume(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => undefined);
  }

  setMonitorVolume(v: number): void {
    if (this.monitor) this.monitor.gain.value = clamp(v, 0, 1);
  }

  connectExport(dest: MediaStreamAudioDestinationNode): void {
    this.ensureContext();
    if (this.master && this.exportDest !== dest) {
      try {
        this.master.connect(dest);
        this.exportDest = dest;
      } catch {
        /* ignore */
      }
    }
  }

  disconnectExport(): void {
    if (this.master && this.exportDest) {
      try {
        this.master.disconnect(this.exportDest);
      } catch {
        /* ignore */
      }
    }
    this.exportDest = null;
  }

  // ---------- assets ----------

  registerAsset(a: Asset, url?: string): void {
    this.assets.set(a.id, a);
    if (url) this.urls.set(a.id, url);
  }

  getAsset(id: string): Asset | undefined {
    return this.assets.get(id);
  }

  urlFor(assetId: string): string | undefined {
    return this.urls.get(assetId);
  }

  /** load assets (meta+blobs) referenced by a project into memory */
  async loadProjectAssets(p: Project): Promise<void> {
    const ids = new Set<string>();
    for (const t of p.tracks)
      for (const c of t.clips)
        if (c.kind === 'video' || c.kind === 'image' || c.kind === 'audio') ids.add((c as MediaClip | AudioClip).assetId);
    const metas = await getAssets([...ids]);
    for (const meta of metas) {
      if (this.urls.has(meta.id)) {
        this.assets.set(meta.id, meta);
        continue;
      }
      const blob = await getBlob(meta.id);
      if (!blob) continue;
      const url = URL.createObjectURL(blob);
      this.registerAsset(meta, url);
      if (meta.kind === 'image') this.warmImage(meta);
    }
  }

  private warmImage(a: Asset): void {
    if (this.images.has(a.id)) return;
    const url = this.urls.get(a.id);
    if (!url) return;
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    this.images.set(a.id, img);
  }

  imageFor(assetId: string): HTMLImageElement | null {
    const a = this.assets.get(assetId);
    if (!a) return null;
    if (a.kind !== 'image') return null;
    this.warmImage(a);
    const img = this.images.get(assetId);
    if (img && img.complete && img.naturalWidth > 0) return img;
    return null;
  }

  // ---------- elements ----------

  elementFor(clip: MediaClip | AudioClip): AnyMediaEl | null {
    const asset = this.assets.get(clip.assetId);
    if (!asset) return null;
    let el = this.els.get(clip.id);
    if (!el) {
      if (asset.kind === 'video') {
        const v = document.createElement('video');
        v.playsInline = true;
        v.preload = 'auto';
        v.muted = false;
        v.setAttribute('playsinline', '');
        v.setAttribute('webkit-playsinline', '');
        Object.assign(v.style, {
          position: 'fixed',
          left: '0px',
          top: '0px',
          width: '2px',
          height: '2px',
          opacity: '0.01',
          pointerEvents: 'none',
          zIndex: '-1',
        });
        document.body.appendChild(v);
        el = v;
      } else if (asset.kind === 'audio') {
        const a = document.createElement('audio');
        a.preload = 'auto';
        Object.assign(a.style, {
          position: 'fixed',
          left: '0px',
          top: '0px',
          width: '2px',
          height: '2px',
          opacity: '0.01',
          pointerEvents: 'none',
          zIndex: '-1',
        });
        document.body.appendChild(a);
        el = a;
      } else {
        return null;
      }
      const url = this.urls.get(asset.id);
      if (!url) {
        el.remove();
        return null;
      }
      const notify = () => {
        try {
          this.onMediaEvent?.();
        } catch {
          /* ignore */
        }
      };
      el.addEventListener('loadeddata', notify);
      el.addEventListener('seeked', notify);
      el.src = url;
      el.load();
      this.els.set(clip.id, el);
      this.wire(el);
    }
    return el;
  }

  private wire(el: AnyMediaEl): void {
    if (this.wired.has(el)) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.master) return;
    try {
      const src = ctx.createMediaElementSource(el);
      const low = ctx.createBiquadFilter();
      low.type = 'lowshelf';
      low.frequency.value = 220;
      low.gain.value = 0;
      const high = ctx.createBiquadFilter();
      high.type = 'highshelf';
      high.frequency.value = 3600;
      high.gain.value = 0;
      const g = ctx.createGain();
      src.connect(low);
      low.connect(high);
      high.connect(g);
      g.connect(this.master);
      this.eqLow.set(el, low);
      this.eqHigh.set(el, high);
      this.gains.set(el, g);
      this.wired.add(el);
    } catch {
      /* element already wired or not supported */
    }
  }

  /** apply bass/treble shelf boosts (0..1) for a clip; no-op when unchanged */
  applyEq(clipId: string, el: AnyMediaEl, bass: number, treble: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const prev = this.eqApplied.get(clipId);
    const b = clamp(bass, 0, 1);
    const tr = clamp(treble, 0, 1);
    if (prev && prev.bass === b && prev.treble === tr) return;
    this.eqApplied.set(clipId, { bass: b, treble: tr });
    const low = this.eqLow.get(el);
    const high = this.eqHigh.get(el);
    if (low) {
      try {
        low.gain.setTargetAtTime(b * 14, ctx.currentTime, 0.03);
      } catch {
        low.gain.value = b * 14;
      }
    }
    if (high) {
      try {
        high.gain.setTargetAtTime(tr * 14, ctx.currentTime, 0.03);
      } catch {
        high.gain.value = tr * 14;
      }
    }
  }

  // ---------- voice fx (per-clip audio effects) ----------

  private teardownVoiceFx(clipId: string): void {
    const nodes = this.fxChains.get(clipId);
    if (nodes) {
      for (const n of nodes) {
        try {
          n.disconnect();
        } catch {
          /* ignore */
        }
      }
      this.fxChains.delete(clipId);
    }
    const osc = this.fxOscillators.get(clipId);
    if (osc) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        /* ignore */
      }
      this.fxOscillators.delete(clipId);
    }
    this.voiceApplied.delete(clipId);
  }

  /** route a clip's audio through its voice effect (echo / space / robot) */
  applyVoiceFx(clipId: string, fx: VoiceFx): void {
    if (this.voiceApplied.get(clipId) === fx) return;
    this.voiceApplied.set(clipId, fx);
    const ctx = this.ensureContext();
    const el = this.els.get(clipId);
    const g = el ? this.gains.get(el) : null;
    if (!ctx || !g || !this.master) return;

    this.teardownVoiceFx(clipId);
    this.voiceApplied.set(clipId, fx);

    // dry path first — fx chains replace it
    try {
      g.disconnect();
    } catch {
      /* ignore */
    }
    const dry = ctx.createGain();
    dry.gain.value = 1;
    g.connect(dry);
    dry.connect(this.master);
    const nodes: AudioNode[] = [dry];
    if (fx === 'none') {
      this.fxChains.set(clipId, nodes);
      return;
    }

    try {
      if (fx === 'echo' || fx === 'space') {
        const delay = ctx.createDelay(2);
        delay.delayTime.value = fx === 'echo' ? 0.28 : 0.16;
        const fb = ctx.createGain();
        fb.gain.value = fx === 'echo' ? 0.42 : 0.55;
        const wet = ctx.createGain();
        wet.gain.value = fx === 'echo' ? 0.5 : 0.6;
        dry.gain.value = fx === 'echo' ? 0.8 : 0.7;
        g.connect(delay);
        delay.connect(fb);
        fb.connect(delay);
        if (fx === 'space') {
          // shimmering, spacious tail: lowpass + second longer tap
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 2400;
          const delay2 = ctx.createDelay(2);
          delay2.delayTime.value = 0.37;
          const wet2 = ctx.createGain();
          wet2.gain.value = 0.3;
          delay.connect(lp);
          lp.connect(wet);
          wet.connect(this.master);
          lp.connect(delay2);
          delay2.connect(wet2);
          wet2.connect(this.master);
          nodes.push(delay, fb, wet, lp, delay2, wet2);
        } else {
          delay.connect(wet);
          wet.connect(this.master);
          nodes.push(delay, fb, wet);
        }
      } else if (fx === 'robot') {
        // ring-mod-ish: square-wave amplitude modulation of the voice
        const ring = ctx.createGain();
        ring.gain.value = 0;
        const osc = ctx.createOscillator();
        osc.type = 'square';
        osc.frequency.value = 62;
        const depth = ctx.createGain();
        depth.gain.value = 1;
        osc.connect(depth);
        depth.connect(ring.gain);
        osc.start();
        dry.gain.value = 0.55;
        g.connect(ring);
        ring.connect(this.master);
        this.fxOscillators.set(clipId, osc);
        nodes.push(ring, depth);
      }
    } catch {
      /* ignore — fall back to dry path */
    }
    this.fxChains.set(clipId, nodes);
  }

  releaseClip(clipId: string): void {
    this.teardownVoiceFx(clipId);
    const el = this.els.get(clipId);
    if (!el) return;
    try {
      el.pause();
      el.removeAttribute('src');
      el.load();
      el.remove();
    } catch {
      /* ignore */
    }
    const g = this.gains.get(el);
    if (g) {
      try {
        g.disconnect();
      } catch {
        /* ignore */
      }
      this.gains.delete(el);
    }
    const lo = this.eqLow.get(el);
    const hi = this.eqHigh.get(el);
    if (lo) {
      try {
        lo.disconnect();
      } catch {
        /* ignore */
      }
      this.eqLow.delete(el);
    }
    if (hi) {
      try {
        hi.disconnect();
      } catch {
        /* ignore */
      }
      this.eqHigh.delete(el);
    }
    this.eqApplied.delete(clipId);
    this.wired.delete(el);
    this.els.delete(clipId);
  }

  releaseAll(): void {
    for (const id of [...this.els.keys()]) this.releaseClip(id);
  }

  // ---------- playback sync ----------

  /**
   * Aligns every media element with project time `t`.
   * playing=false => elements paused & seeked (scrub mode).
   */
  sync(t: number, playing: boolean): void {
    const p = this.project;
    if (!p) return;
    const active = new Set<string>();

    for (const track of p.tracks) {
      for (const clip of track.clips) {
        if (clip.kind !== 'video' && clip.kind !== 'image' && clip.kind !== 'audio') continue;
        const len = clipLen(clip);
        const isActive = t >= clip.start - 0.0005 && t < clip.start + len + 0.0005;
        if (!isActive) continue;
        if (clip.kind === 'image') {
          active.add(clip.id);
          continue;
        }
        const el = this.elementFor(clip as MediaClip | AudioClip);
        if (!el) continue;
        active.add(clip.id);
        const vf = (clip as AudioClip).voiceFx ?? 'none';
        this.applyVoiceFx(clip.id, vf);
        const mcEq = clip as AudioClip & { bass?: number; treble?: number };
        this.applyEq(clip.id, el, mcEq.bass ?? 0, mcEq.treble ?? 0);

        const mediaClip = clip as MediaClip | AudioClip;
        const speed = mediaClip.kind === 'video' ? clamp(mediaClip.speed, 0.0625, 16) : 1;
        const desired = mediaClip.in + (t - clip.start) * speed;

        try {
          el.playbackRate = speed;
        } catch {
          /* ignore */
        }

        const drift = Math.abs(el.currentTime - desired);
        if (playing) {
          if (el.paused) el.play().catch(() => undefined);
          if (drift > 0.2) {
            try {
              el.currentTime = desired;
            } catch {
              /* not seekable yet */
            }
          }
        } else {
          if (!el.paused) el.pause();
          if (drift > 0.03) {
            try {
              el.currentTime = desired;
            } catch {
              /* not seekable yet */
            }
          }
        }

        // volume + fades (track mute silences everything on the track)
        const g = this.gains.get(el);
        if (g && this.ctx) {
          const f = fadeFactor(mediaClip, t, len);
          const vol = clip.muted || track.muted ? 0 : clamp(mediaClip.volume, 0, 2) * f;
          g.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.02);
        }
      }
    }

    // pause everything not active
    for (const [clipId, el] of this.els) {
      if (!active.has(clipId) && !el.paused) el.pause();
    }
  }

  // ---------- thumbnails ----------

  /** generate a strip of thumbnails for a video clip (async, best-effort) */
  async generateThumbs(clip: MediaClip, count = 8): Promise<string[]> {
    const asset = this.assets.get(clip.assetId);
    if (!asset || asset.kind !== 'video') return [];
    const url = this.urls.get(asset.id);
    if (!url) return [];
    const n = Math.max(1, Math.min(count, Math.ceil(clipLen(clip) * 2)));
    const v = document.createElement('video');
    v.playsInline = true;
    v.muted = true;
    v.preload = 'auto';
    v.src = url;
    Object.assign(v.style, { position: 'fixed', left: '-9999px', top: '0', width: '2px', height: '2px', opacity: '0' });
    document.body.appendChild(v);

    const seekTo = (time: number): Promise<void> =>
      new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          v.removeEventListener('seeked', finish);
          resolve();
        };
        v.addEventListener('seeked', finish);
        try {
          v.currentTime = time;
        } catch {
          finish();
        }
        setTimeout(finish, 1200); // safety
      });

    const out: string[] = [];
    try {
      await new Promise<void>((resolve) => {
        if (v.readyState >= 1) resolve();
        else {
          v.addEventListener('loadedmetadata', () => resolve(), { once: true });
          setTimeout(resolve, 2500);
        }
      });
      const vw = v.videoWidth || asset.width || 320;
      const vh = v.videoHeight || asset.height || 180;
      const tw = 128;
      const th = Math.max(2, Math.round((tw * vh) / vw));
      const canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const c2 = canvas.getContext('2d');
      if (!c2) throw new Error('no 2d context');
      const span = Math.max(0.05, clip.out - clip.in);
      for (let i = 0; i < n; i++) {
        const time = clip.in + (span * (i + 0.5)) / n;
        await seekTo(Math.min(time, Math.max(0, (v.duration || clip.out) - 0.05)));
        try {
          c2.drawImage(v, 0, 0, tw, th);
          out.push(canvas.toDataURL('image/jpeg', 0.62));
        } catch {
          /* tainted or decode issue — skip this thumb */
        }
      }
      if (out.length > 0 && !asset.poster) {
        // stash first frame as poster for project covers
        asset.poster = out[0];
      }
    } finally {
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
        v.remove();
      } catch {
        /* ignore */
      }
    }
    return out;
  }

  /** single poster frame for a video asset (used for covers / filter previews) */
  async generatePoster(assetId: string): Promise<string | null> {
    const asset = this.assets.get(assetId);
    if (!asset || asset.kind !== 'video') return null;
    const url = this.urls.get(assetId);
    if (!url) return null;
    const v = document.createElement('video');
    v.playsInline = true;
    v.muted = true;
    v.preload = 'auto';
    v.src = url;
    Object.assign(v.style, { position: 'fixed', left: '-9999px', top: '0', width: '2px', height: '2px', opacity: '0' });
    document.body.appendChild(v);
    try {
      await new Promise<void>((resolve) => {
        if (v.readyState >= 2) resolve();
        else {
          v.addEventListener('loadeddata', () => resolve(), { once: true });
          setTimeout(resolve, 2500);
        }
      });
      const seekTime = Math.min(0.5, (v.duration || 2) * 0.1);
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          v.removeEventListener('seeked', finish);
          resolve();
        };
        v.addEventListener('seeked', finish);
        try {
          v.currentTime = seekTime;
        } catch {
          finish();
        }
        setTimeout(finish, 1200);
      });
      const vw = v.videoWidth || 320;
      const vh = v.videoHeight || 180;
      const tw = 320;
      const th = Math.max(2, Math.round((tw * vh) / vw));
      const canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const c2 = canvas.getContext('2d');
      if (!c2) return null;
      c2.drawImage(v, 0, 0, tw, th);
      const data = canvas.toDataURL('image/jpeg', 0.7);
      asset.poster = data;
      return data;
    } catch {
      return null;
    } finally {
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
        v.remove();
      } catch {
        /* ignore */
      }
    }
  }

  /** decode an audio blob into normalized peaks for waveform display */
  async generateWaveform(assetId: string, buckets = 220): Promise<number[] | null> {
    const asset = this.assets.get(assetId);
    if (!asset || asset.kind !== 'audio') return null;
    const blob = await getBlob(assetId);
    if (!blob) return null;
    const ctx = this.ensureContext();
    if (!ctx) return null;
    try {
      const buf = await blob.arrayBuffer();
      const audio = await ctx.decodeAudioData(buf.slice(0));
      const data = audio.getChannelData(0);
      const step = Math.max(1, Math.floor(data.length / buckets));
      const peaks: number[] = [];
      let max = 0.0001;
      for (let i = 0; i < buckets; i++) {
        let peak = 0;
        const start = i * step;
        for (let j = start; j < Math.min(start + step, data.length); j += 4) {
          const v = Math.abs(data[j]);
          if (v > peak) peak = v;
        }
        peaks.push(peak);
        if (peak > max) max = peak;
      }
      const norm = peaks.map((v) => clamp(v / max, 0.04, 1));
      asset.waveform = norm;
      return norm;
    } catch {
      return null;
    }
  }
}

export const engine = new MediaEngine();

/** Build the standard empty project with 4 lanes. */
export function emptyProject(name: string): Project {
  const now = Date.now();
  return {
    id: uid('prj'),
    name,
    ratio: '9:16',
    origW: 0,
    origH: 0,
    bg: { type: 'blur', color: '#000000' },
    tracks: [
      { id: uid('trk'), kind: 'video', clips: [] },
      { id: uid('trk'), kind: 'audio', clips: [] },
      { id: uid('trk'), kind: 'text', clips: [] },
      { id: uid('trk'), kind: 'sticker', clips: [] },
    ],
    effects: { vignette: 0, grain: 0, shake: 0, glow: 0 },
    createdAt: now,
    updatedAt: now,
  };
}

export function collectAssetIds(p: Project): string[] {
  const ids = new Set<string>();
  for (const t of p.tracks)
    for (const c of t.clips)
      if (c.kind !== 'text' && c.kind !== 'sticker') ids.add((c as MediaClip | AudioClip).assetId);
  return [...ids];
}

export function clipKindOf(c: Clip): string {
  return c.kind;
}