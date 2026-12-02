import { useMemo, useRef, useState } from 'react';
import { useApp } from '../../state/store';
import { playback } from '../../engine/playback';
import { Icon } from '../Icons';
import { Sheet, Hint, ToggleRow } from '../common/Controls';
import { exportProject, downloadBlob, shareBlob, ExportCancelled } from '../../engine/exporter';
import { EXPORT_QUALITIES, FPS_OPTIONS, pickRecorderFormat, resolveRatio } from '../../lib/constants';
import { fmtBytes, projectDuration, uid } from '../../lib/helpers';
import type { ExportItem } from '../../lib/types';

// ================= MEDIA =================

export function MediaSheet() {
  const importFiles = useApp((s) => s.importFiles);
  const importing = useApp((s) => s.importing);
  const openSheet = useApp((s) => s.openSheet);
  const library = useApp((s) => s.library);
  const addAssetToTimeline = useApp((s) => s.addAssetToTimeline);
  const fileRefs = {
    video: useRef<HTMLInputElement>(null),
    image: useRef<HTMLInputElement>(null),
    audio: useRef<HTMLInputElement>(null),
  };

  const pick = (kind: 'video' | 'image' | 'audio') => fileRefs[kind].current?.click();

  const onFiles = (kind: 'video' | 'image' | 'audio') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length) void importFiles(files);
    e.target.value = '';
    void kind;
  };

  return (
    <Sheet title="Add media" onClose={() => openSheet(null)}>
      <div className="media-grid">
        <button className="media-card" onClick={() => pick('video')} disabled={importing}>
          <span className="media-icon video">
            <Icon name="video" size={24} />
          </span>
          <strong>Videos</strong>
          <small>MP4, WebM, MOV…</small>
        </button>
        <button className="media-card" onClick={() => pick('image')} disabled={importing}>
          <span className="media-icon photo">
            <Icon name="photo" size={24} />
          </span>
          <strong>Photos</strong>
          <small>JPG, PNG, WebP…</small>
        </button>
        <button className="media-card" onClick={() => pick('audio')} disabled={importing}>
          <span className="media-icon audio">
            <Icon name="music" size={24} />
          </span>
          <strong>Music</strong>
          <small>MP3, WAV, M4A…</small>
        </button>
      </div>
      <input ref={fileRefs.video} type="file" accept="video/*" multiple hidden onChange={onFiles('video')} />
      <input ref={fileRefs.image} type="file" accept="image/*" multiple hidden onChange={onFiles('image')} />
      <input ref={fileRefs.audio} type="file" accept="audio/*" multiple hidden onChange={onFiles('audio')} />

      {library.length > 0 && (
        <>
          <span className="field-label">Recent media — tap to add at playhead</span>
          <div className="recent-row">
            {library.slice(0, 12).map((a) => (
              <button key={a.id} type="button" className="recent-chip" onClick={() => addAssetToTimeline(a.id)} title={a.name}>
                <span className="recent-icon" aria-hidden>
                  {a.kind === 'video' ? '🎬' : a.kind === 'audio' ? '🎵' : '🖼️'}
                </span>
                <span className="recent-name">{a.name}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {importing && (
        <div className="importing">
          <span className="spinner" /> Importing…
        </div>
      )}
      <Hint>Everything is processed locally on your device — nothing is uploaded.</Hint>
    </Sheet>
  );
}

// ================= EXPORT =================

export function ExportSheet() {
  const project = useApp((s) => s.project);
  const openSheet = useApp((s) => s.openSheet);
  const saveExport = useApp((s) => s.saveExport);
  const toast = useApp((s) => s.toast);

  const [quality, setQuality] = useState('hd');
  const [fps, setFps] = useState(30);
  const [silent, setSilent] = useState(true);
  const [phase, setPhase] = useState<'setup' | 'running' | 'done'>('setup');
  const [progress, setProgress] = useState(0);
  const [label, setLabel] = useState('');
  const [result, setResult] = useState<{ blob: Blob; item: ExportItem } | null>(null);
  const cancelRef = useRef(false);

  const duration = projectDuration(project);

  const target = useMemo(() => {
    if (!project) return { w: 720, h: 1280, bps: 5_000_000 };
    const base = resolveRatio(project.ratio, project.origW, project.origH);
    const q = EXPORT_QUALITIES.find((x) => x.key === quality) ?? EXPORT_QUALITIES[1];
    let w: number;
    let h: number;
    if (q.shortSide === 0) {
      w = base.w;
      h = base.h;
    } else {
      const s = q.shortSide / Math.min(base.w, base.h);
      w = Math.round((base.w * s) / 2) * 2;
      h = Math.round((base.h * s) / 2) * 2;
    }
    const bps = Math.round(q.bps * (fps / 30));
    return { w, h, bps };
  }, [project, quality, fps]);

  const fmt = useMemo(() => pickRecorderFormat(), []);

  if (!project) return null;

  const start = async () => {
    cancelRef.current = false;
    playback.pause();
    setPhase('running');
    setProgress(0);
    setLabel('Preparing…');
    try {
      const blob = await exportProject(
        project,
        {
          width: target.w,
          height: target.h,
          fps,
          bitrate: target.bps,
          mime: fmt.mime,
          ext: fmt.ext,
          silent,
        },
        (p) => {
          setProgress(p.progress);
          setLabel(p.label);
        },
        () => cancelRef.current
      );
      const item: ExportItem = {
        id: uid('exp'),
        name: `${project.name}-editit`,
        mime: blob.type || 'video/webm',
        ext: fmt.ext,
        size: blob.size,
        duration,
        createdAt: Date.now(),
      };
      await saveExport(item, blob);
      setResult({ blob, item });
      setPhase('done');
    } catch (e) {
      const err = e as Error;
      if (err?.name === 'ExportCancelled' || err instanceof ExportCancelled) {
        setPhase('setup');
        toast('Export cancelled', 'info');
      } else {
        setPhase('setup');
        toast(err?.message || 'Export failed', 'error');
      }
    }
  };

  const canShare = typeof navigator !== 'undefined' && 'canShare' in navigator;

  return (
    <Sheet title={phase === 'done' ? 'Export complete' : 'Export video'} onClose={() => phase !== 'running' && openSheet(null)}>
      {phase === 'setup' && (
        <div className="panel">
          {duration <= 0.01 ? (
            <Hint>Add some clips to your timeline first.</Hint>
          ) : (
            <>
              <span className="field-label">Resolution</span>
              <div className="chip-grid">
                {EXPORT_QUALITIES.map((q) => (
                  <button
                    key={q.key}
                    type="button"
                    className={`chip${quality === q.key ? ' active' : ''}`}
                    onClick={() => setQuality(q.key)}
                  >
                    {q.label}
                  </button>
                ))}
              </div>

              <span className="field-label">Frame rate</span>
              <div className="chip-grid">
                {FPS_OPTIONS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={`chip${fps === f ? ' active' : ''}`}
                    onClick={() => setFps(f)}
                  >
                    {f} fps
                  </button>
                ))}
              </div>

              <ToggleRow label="Mute sound while exporting" value={silent} onChange={setSilent} />

              <div className="export-summary">
                <span>
                  {target.w}×{target.h} · {fps}fps · {fmt.ext.toUpperCase()} · {fmtBytes(target.bps / 8)}/s
                </span>
                <span>~{fmtDurationSafe(duration)} long · ≈{fmtBytes((target.bps / 8) * duration)} total</span>
              </div>
              <Hint>Export plays the timeline once in real time — keep this app open until it finishes.</Hint>

              <button className="btn-primary big" onClick={() => void start()}>
                <Icon name="download" size={18} /> Start export
              </button>
            </>
          )}
        </div>
      )}

      {phase === 'running' && (
        <div className="panel export-running">
          <div className="progress-ring">
            <svg viewBox="0 0 120 120">
              <circle cx="60" cy="60" r="52" className="ring-bg" />
              <circle
                cx="60"
                cy="60"
                r="52"
                className="ring-fg"
                strokeDasharray={`${2 * Math.PI * 52}`}
                strokeDashoffset={`${2 * Math.PI * 52 * (1 - progress)}`}
              />
            </svg>
            <strong>{Math.round(progress * 100)}%</strong>
          </div>
          <p className="export-label">{label}</p>
          <button
            className="btn-ghost"
            onClick={() => {
              cancelRef.current = true;
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {phase === 'done' && result && (
        <div className="panel">
          <div className="export-done">
            <Icon name="check" size={30} />
            <strong>
              {result.item.name}.{result.item.ext}
            </strong>
            <span>
              {fmtBytes(result.blob.size)} · {fmtDurationSafe(duration)}
            </span>
          </div>
          <div className="panel-actions col">
            <button
              className="btn-primary big"
              onClick={() => downloadBlob(result.blob, `${result.item.name}.${result.item.ext}`)}
            >
              <Icon name="download" size={18} /> Download
            </button>
            {canShare && (
              <button
                className="btn-ghost"
                onClick={() => {
                  void shareBlob(result.blob, `${result.item.name}.${result.item.ext}`, result.item.mime);
                }}
              >
                <Icon name="share" size={16} /> Share
              </button>
            )}
            <button className="btn-ghost" onClick={() => openSheet(null)}>
              Done — saved to Exports
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

function fmtDurationSafe(t: number): string {
  const total = Math.max(0, Math.round(t));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}