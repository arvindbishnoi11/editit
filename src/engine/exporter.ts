import { engine } from './media';
import { renderFrame } from './render';
import { projectDuration } from '../lib/helpers';
import type { ExportOpts, Project } from '../lib/types';

export interface ExportProgress {
  progress: number; // 0..1
  label: string;
}

export class ExportCancelled extends Error {
  constructor() {
    super('Export cancelled');
    this.name = 'ExportCancelled';
  }
}

/** true while an export owns the media elements */
let exporting = false;
export function isExporting(): boolean {
  return exporting;
}

/**
 * Real-time export: plays the timeline once while drawing to an offscreen
 * canvas; canvas stream + WebAudio graph are captured with MediaRecorder.
 * Works everywhere MediaRecorder works (Chrome/Android: MP4 or WebM).
 */
export async function exportProject(
  project: Project,
  opts: ExportOpts,
  onProgress: (p: ExportProgress) => void,
  shouldCancel: () => boolean
): Promise<Blob> {
  try {
    return await exportProjectInner(project, opts, onProgress, shouldCancel);
  } catch (e) {
    exporting = false;
    throw e;
  }
}

async function exportProjectInner(
  project: Project,
  opts: ExportOpts,
  onProgress: (p: ExportProgress) => void,
  shouldCancel: () => boolean
): Promise<Blob> {
  const d = projectDuration(project);
  if (d <= 0.01) throw new Error('Project is empty');
  if (typeof MediaRecorder === 'undefined') throw new Error('Recording is not supported in this browser');
  if (exporting) throw new Error('Another export is already running');
  exporting = true;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas not available');

  const actx = engine.ensureContext();
  if (!actx) throw new Error('Audio engine not available');
  engine.resume();
  if (actx.state === 'suspended') {
    try {
      await actx.resume();
    } catch {
      /* keep going; audio may be silent */
    }
  }

  const streamDest = actx.createMediaStreamDestination();
  engine.connectExport(streamDest);
  engine.setMonitorVolume(opts.silent ? 0 : 1);

  const vStream = canvas.captureStream(opts.fps);
  const tracks: MediaStreamTrack[] = [
    ...vStream.getVideoTracks(),
    ...streamDest.stream.getAudioTracks(),
  ];
  const stream = new MediaStream(tracks);

  let mime = opts.mime;
  try {
    if (mime && !MediaRecorder.isTypeSupported(mime)) mime = '';
  } catch {
    mime = '';
  }

  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: opts.bitrate } : { videoBitsPerSecond: opts.bitrate });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  const stopped = new Promise<void>((resolve) => {
    rec.onstop = () => resolve();
  });

  // rewind
  engine.sync(0, false);
  renderFrame({
    canvas,
    project,
    t: 0,
    targetW: opts.width,
    targetH: opts.height,
    getVideo: (clip) => engine.elementFor(clip) as HTMLVideoElement | null,
    getImage: (id) => engine.imageFor(id),
    getAsset: (id) => engine.getAsset(id),
  });

  onProgress({ progress: 0, label: 'Starting recorder…' });
  rec.start(300);

  try {
    await new Promise<void>((resolve, reject) => {
      let time = 0;
      let last = performance.now();
      let cancelled = false;
      const loop = (now: number) => {
        if (cancelled) return;
        if (shouldCancel()) {
          cancelled = true;
          reject(new ExportCancelled());
          return;
        }        const dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        time += dt;
        if (time >= d) {
          time = d;
          engine.sync(time, false);
          renderFrame({
            canvas,
            project,
            t: time,
            targetW: opts.width,
            targetH: opts.height,
            getVideo: (clip) => engine.elementFor(clip) as HTMLVideoElement | null,
            getImage: (id) => engine.imageFor(id),
            getAsset: (id) => engine.getAsset(id),
          });
          onProgress({ progress: 1, label: 'Finalizing…' });
          resolve();
          return;
        }
        engine.sync(time, true);
        renderFrame({
          canvas,
          project,
          t: time,
          targetW: opts.width,
          targetH: opts.height,
          getVideo: (clip) => engine.elementFor(clip) as HTMLVideoElement | null,
          getImage: (id) => engine.imageFor(id),
          getAsset: (id) => engine.getAsset(id),
        });
        onProgress({ progress: time / d, label: 'Rendering…' });
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    });
  } finally {
    if (rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
    }
    await stopped.catch(() => undefined);
    for (const tr of vStream.getTracks()) {
      try {
        tr.stop();
      } catch {
        /* ignore */
      }
    }
    engine.disconnectExport();
    engine.setMonitorVolume(1);
    engine.sync(d, false);
    exporting = false;
  }

  const outMime = (mime || chunks[0]?.type || 'video/webm').split(';')[0];
  const blob = new Blob(chunks, { type: outMime });
  if (blob.size === 0) throw new Error('Recorder produced no data — try again');
  return blob;
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function shareBlob(blob: Blob, name: string, mime: string): Promise<boolean> {
  try {
    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean;
      share?: (data: ShareData) => Promise<void>;
    };
    if (!nav.share || !nav.canShare) return false;
    const file = new File([blob], name, { type: mime });
    if (!nav.canShare({ files: [file] })) return false;
    await nav.share({ files: [file], title: name });
    return true;
  } catch {
    return false;
  }
}