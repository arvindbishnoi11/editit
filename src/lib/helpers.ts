import type { Clip, MediaClip, AudioClip, Project, Track } from './types';

let counter = 0;
export function uid(prefix = 'id'): string {
  counter = (counter + 1) % 100000;
  return `${prefix}_${Date.now().toString(36)}_${counter.toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function easeInOut(p: number): number {
  return p * p * (3 - 2 * p);
}

export function easeOut(p: number): number {
  return 1 - (1 - p) * (1 - p);
}

export function deepClone<T>(v: T): T {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(v);
    } catch {
      /* fall through */
    }
  }
  return JSON.parse(JSON.stringify(v)) as T;
}

/** mm:ss.t timecode */
export function fmtTime(t: number): string {
  if (!isFinite(t) || t < 0) t = 0;
  const tenths = Math.floor((t % 1) * 10);
  const total = Math.floor(t);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}.${tenths}`;
}

export function fmtDuration(t: number): string {
  if (!isFinite(t) || t <= 0) return '0:00';
  const total = Math.round(t);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** timeline length of any clip, seconds */
export function clipLen(c: Clip): number {
  if (c.kind === 'video' || c.kind === 'image') {
    const m = c as MediaClip;
    return Math.max(0.05, (m.out - m.in) / Math.max(0.0625, m.speed));
  }
  if (c.kind === 'audio') {
    const a = c as AudioClip;
    return Math.max(0.05, a.out - a.in);
  }
  return Math.max(0.1, (c as { len: number }).len);
}

export function clipEnd(c: Clip): number {
  return c.start + clipLen(c);
}

export function projectDuration(p: Project | null): number {
  if (!p) return 0;
  let d = 0;
  for (const t of p.tracks) for (const c of t.clips) d = Math.max(d, clipEnd(c));
  return d;
}

export function getTrack(p: Project, kind: Track['kind']): Track | undefined {
  return p.tracks.find((t) => t.kind === kind);
}

export function videoTrack(p: Project): Track {
  let t = getTrack(p, 'video');
  if (!t) {
    t = { id: uid('trk'), kind: 'video', clips: [] };
    p.tracks.push(t);
  }
  return t;
}

export function trackOf(p: Project, clipId: string): Track | null {
  for (const t of p.tracks) if (t.clips.some((c) => c.id === clipId)) return t;
  return null;
}

export function findClip(p: Project, clipId: string | null): Clip | null {
  if (!clipId || !p) return null;
  for (const t of p.tracks) {
    const c = t.clips.find((x) => x.id === clipId);
    if (c) return c;
  }
  return null;
}

export function findClipIndex(p: Project, clipId: string): { track: Track; index: number } | null {
  for (const t of p.tracks) {
    const index = t.clips.findIndex((x) => x.id === clipId);
    if (index >= 0) return { track: t, index };
  }
  return null;
}

/**
 * Re-flow the video track so clips are strictly sequential (no gaps).
 * Transitions on a clip pull it to overlap the previous clip's tail.
 */
export function reflowVideoTrack(p: Project): void {
  const trk = getTrack(p, 'video');
  if (!trk) return;
  trk.clips.sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (let i = 0; i < trk.clips.length; i++) {
    const c = trk.clips[i] as MediaClip;
    if (i === 0) {
      c.start = 0;
      continue;
    }
    const prev = trk.clips[i - 1] as MediaClip;
    const prevEnd = prev.start + clipLen(prev);
    let start = prevEnd;
    if (c.transition && c.transition.type !== 'none') {
      const myLen = clipLen(c);
      const maxD = Math.min(clipLen(prev) * 0.9, myLen * 0.9);
      const d = clamp(c.transition.duration, 0.1, Math.max(0.1, maxD));
      c.transition.duration = d;
      start = Math.max(prev.start + 0.05, prevEnd - d);
    }
    c.start = start;
    cursor = start;
  }
  void cursor;
}

/** volume multiplier from clip fades at time t (1 when no fades) */
export function fadeFactor(c: { start: number; fadeIn?: number; fadeOut?: number }, t: number, len: number): number {
  const local = t - c.start;
  if (local < 0) return 0;
  let f = 1;
  const fi = c.fadeIn ?? 0;
  const fo = c.fadeOut ?? 0;
  if (fi > 0 && local < fi) f = Math.min(f, local / fi);
  if (fo > 0 && local > len - fo) f = Math.min(f, Math.max(0, (len - local) / fo));
  return clamp(f, 0, 1);
}

export function isMediaClip(c: Clip | null | undefined): c is MediaClip {
  return !!c && (c.kind === 'video' || c.kind === 'image');
}

export function baseName(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

let hapticsEnabled = true;

export function setHapticsEnabled(b: boolean): void {
  hapticsEnabled = b;
}

export function vibrate(ms = 10): void {
  if (!hapticsEnabled) return;
  try {
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch {
    /* not supported */
  }
}