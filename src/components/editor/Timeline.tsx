import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../state/store';
import { playback } from '../../engine/playback';
import { engine } from '../../engine/media';
import { clamp, clipLen, fmtDuration, projectDuration } from '../../lib/helpers';
import { Icon } from '../Icons';
import type { Clip, MediaClip, Track, TrackKind } from '../../lib/types';

const TRACK_H: Record<TrackKind, number> = { video: 58, audio: 44, text: 36, sticker: 36 };
const RULER_H = 26;
const ZOOM_STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200];

function TrackHeadIcon({ kind }: { kind: TrackKind }) {
  if (kind === 'video') return <Icon name="film" size={15} />;
  if (kind === 'audio') return <Icon name="music" size={15} />;
  if (kind === 'text') return <Icon name="text" size={15} />;
  return <Icon name="sticker" size={15} />;
}

// ---------- waveform ----------

function WaveBars({ peaks, width, height }: { peaks: number[] | undefined; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || width < 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = Math.max(2, Math.round(width * dpr));
    c.height = Math.max(2, Math.round(height * dpr));
    const x = c.getContext('2d');
    if (!x) return;
    x.clearRect(0, 0, c.width, c.height);
    x.save();
    x.scale(dpr, dpr);
    const n = Math.max(6, Math.floor(width / 3));
    const bw = width / n;
    x.fillStyle = 'rgba(25,229,160,0.9)';
    for (let i = 0; i < n; i++) {
      const v = peaks && peaks.length ? peaks[Math.min(peaks.length - 1, Math.floor((i / n) * peaks.length))] : 0.25;
      const h = Math.max(1.5, v * (height - 4));
      x.fillRect(i * bw, (height - h) / 2, Math.max(1, bw - 1.3), h);
    }
    x.restore();
  }, [peaks, width, height]);
  return <canvas ref={ref} style={{ width, height, display: 'block' }} />;
}

// ---------- clip ----------

interface ClipViewProps {
  clip: Clip;
  trackKind: TrackKind;
  pps: number;
  selected: boolean;
  locked: boolean;
  snapTargets: number[];
  onSelect: (id: string) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onMove: (newStart: number) => void;
  onTrim: (edge: 'start' | 'end', orig: { start: number; in: number; out: number; len: number }, dt: number) => void;
}

function ClipView({ clip, trackKind, pps, selected, locked, snapTargets, onSelect, onDragStart, onDragEnd, onMove, onTrim }: ClipViewProps) {
  const drag = useRef<
    | null
    | {
        mode: 'move' | 'start' | 'end';
        startX: number;
        orig: { start: number; in: number; out: number; len: number };
        pushed: boolean;
      }
  >(null);

  const len = clipLen(clip);
  const width = Math.max(20, len * pps);
  const height = TRACK_H[trackKind] - 10;

  const down = (e: React.PointerEvent) => {
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    if (locked) {
      onSelect(clip.id);
      return;
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    onSelect(clip.id);
    const el = e.target as HTMLElement;
    const h = el.dataset ? el.dataset.handle : undefined;
    const mode: 'move' | 'start' | 'end' = h === 'start' ? 'start' : h === 'end' ? 'end' : 'move';
    const mc = clip as Partial<MediaClip>;
    drag.current = {
      mode,
      startX: e.clientX,
      orig: { start: clip.start, in: mc.in ?? 0, out: mc.out ?? len, len },
      pushed: false,
    };
  };

  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    // lazy history: only snapshot once the gesture actually moves
    if (!d.pushed) {
      if (Math.abs(e.clientX - d.startX) < 3) return;
      d.pushed = true;
      onDragStart();
    }
    const dt = (e.clientX - d.startX) / pps;
    if (d.mode === 'move') {
      // magnetic snap: clip start jumps to nearby edges / playhead / zero
      let target = d.orig.start + dt;
      const thr = 8 / pps;
      let best = target;
      let bestDist = thr;
      for (const cand of snapTargets) {
        const dist = Math.abs(target - cand);
        if (dist < bestDist) {
          bestDist = dist;
          best = cand;
        }
      }
      onMove(Math.max(0, best));
    } else {
      onTrim(d.mode, d.orig, dt);
    }
  };

  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d && d.pushed) onDragEnd();
  };

  const asset =
    clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'audio'
      ? engine.getAsset((clip as MediaClip).assetId)
      : undefined;

  let content: React.ReactNode = null;
  if ((clip.kind === 'video' || clip.kind === 'image') && (clip as MediaClip).thumbs?.length) {
    content = (
      <div className="clip-thumbs">
        {(clip as MediaClip).thumbs!.map((src, i) => (
          <img key={i} src={src} alt="" draggable={false} />
        ))}
      </div>
    );
  } else if (clip.kind === 'image' && asset?.poster) {
    content = <img className="clip-single" src={asset.poster} alt="" draggable={false} />;
  } else if (clip.kind === 'audio') {
    content = (
      <div className="clip-audio">
        <WaveBars peaks={asset?.waveform} width={Math.max(2, width - 14)} height={height - 16} />
        <span className="clip-name">{asset?.name ?? 'audio'}</span>
      </div>
    );
  } else if (clip.kind === 'text') {
    content = (
      <div className="clip-text">
        <Icon name="text" size={12} />
        <span>{(clip as { text: string }).text.slice(0, 40) || 'Text'}</span>
      </div>
    );
  } else if (clip.kind === 'sticker') {
    content = (
      <div className="clip-sticker">
        <span>{(clip as { emoji: string }).emoji}</span>
      </div>
    );
  } else {
    content = (
      <div className="clip-ph">
        <Icon name={clip.kind === 'video' ? 'film' : 'photo'} size={15} />
        <span className="clip-name">{asset?.name ?? clip.kind}</span>
      </div>
    );
  }

  return (
    <div
      className={`tl-clip${selected ? ' selected' : ''}${locked ? ' locked' : ''} tk-${clip.kind}`}
      style={{ left: clip.start * pps, width, height }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      {content}
      {width > 46 && <span className="clip-len">{fmtDuration(len)}</span>}
      {hasCustom((clip as MediaClip)) && <span className="fx-dot" aria-hidden>✦</span>}
      {selected && !locked && (
        <>
          <div className="tl-handle start" data-handle="start" />
          <div className="tl-handle end" data-handle="end" />
        </>
      )}
    </div>
  );
}

function hasCustom(mc: Partial<MediaClip>): boolean {
  return !!(
    mc.motion ||
    (mc.fx && mc.fx.length > 0) ||
    mc.voiceFx ||
    (mc.blend && mc.blend !== 'normal') ||
    (mc.opacity !== undefined && mc.opacity < 1) ||
    (mc.zoom !== undefined && mc.zoom !== 1) ||
    mc.panX ||
    mc.panY
  );
}

// ---------- timeline ----------

export function Timeline() {
  const project = useApp((s) => s.project);
  const zoom = useApp((s) => s.zoom);
  const selectedClipId = useApp((s) => s.selectedClipId);
  const selectClip = useApp((s) => s.selectClip);
  const moveClip = useApp((s) => s.moveClip);
  const trimClip = useApp((s) => s.trimClip);
  const dragBegin = useApp((s) => s.dragBegin);
  const dragEnd = useApp((s) => s.dragEnd);
  const seek = useApp((s) => s.seek);
  const zoomBy = useApp((s) => s.zoomBy);
  const setZoom = useApp((s) => s.setZoom);
  const toggleTrackMute = useApp((s) => s.toggleTrackMute);
  const toggleTrackLock = useApp((s) => s.toggleTrackLock);
  const openSheet = useApp((s) => s.openSheet);
  const openTab = useApp((s) => s.openTab);

  const scrollRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [containerW, setContainerW] = useState(320);
  const [pps, setPps] = useState(30);

  const duration = projectDuration(project);
  const tracks: Track[] = project?.tracks ?? [];

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setContainerW(e.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (zoom > 0) {
      setPps(zoom);
    } else {
      const fit = (containerW - 28) / Math.max(duration, 6);
      setPps(clamp(fit, 6, 220));
    }
  }, [zoom, containerW, duration]);

  // playhead position + auto-follow while playing (direct DOM, no re-render)
  useEffect(() => {
    return playback.onTime((t) => {
      const ph = playheadRef.current;
      if (ph) ph.style.transform = `translateX(${t * pps}px)`;
      if (playback.playing) {
        const sc = scrollRef.current;
        if (sc) {
          const x = t * pps;
          if (x < sc.scrollLeft + 24 || x > sc.scrollLeft + sc.clientWidth - 44) {
            sc.scrollLeft = Math.max(0, x - sc.clientWidth * 0.35);
          }
        }
      }
    });
  }, [pps]);

  // ruler scrubbing
  const scrubbing = useRef(false);
  const scrubTo = (clientX: number) => {
    const el = scrollRef.current;
    if (!el || !project) return;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft;
    seek(clamp(x / pps, 0, Math.max(0, duration)));
  };

  const innerW = Math.max(containerW - 4, (duration + 2.5) * pps);

  // ruler ticks
  const ticks: { t: number; x: number }[] = [];
  {
    let step = ZOOM_STEPS[ZOOM_STEPS.length - 1];
    for (const s of ZOOM_STEPS) {
      if (s * pps >= 58) {
        step = s;
        break;
      }
    }
    const count = Math.min(400, Math.ceil(innerW / pps / step) + 1);
    for (let i = 0; i < count; i++) ticks.push({ t: i * step, x: i * step * pps });
  }

  const videoTrack = tracks.find((t) => t.kind === 'video');

  // snap candidates: zero, playhead, every clip edge on every track
  const snapTargets: number[] = [0, playback.time];
  for (const tr of tracks) for (const c of tr.clips) snapTargets.push(c.start, c.start + clipLen(c));

  return (
    <div className="timeline">
      <div className="tl-gutter">
        <div className="tl-gutter-ruler" style={{ height: RULER_H }} />
        {tracks.map((t) => (
          <div key={t.id} className="tl-head" style={{ height: TRACK_H[t.kind] }}>
            <TrackHeadIcon kind={t.kind} />
            <div className="tl-head-btns">
              <button
                type="button"
                className={`tl-head-btn${t.muted ? ' on' : ''}`}
                onClick={() => toggleTrackMute(t.id)}
                aria-label={t.muted ? 'Unmute track' : 'Mute track'}
                title={t.muted ? 'Unmute track' : 'Mute track'}
              >
                <Icon name={t.muted ? 'mute' : 'volume'} size={11} />
              </button>
              <button
                type="button"
                className={`tl-head-btn${t.locked ? ' on' : ''}`}
                onClick={() => toggleTrackLock(t.id)}
                aria-label={t.locked ? 'Unlock track' : 'Lock track'}
                title={t.locked ? 'Unlock track' : 'Lock track'}
              >
                <span aria-hidden>{t.locked ? '🔒' : '🔓'}</span>
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="tl-scroll" ref={scrollRef}>
        <div className="tl-inner" style={{ width: innerW }}>
          <div
            className="tl-ruler"
            style={{ height: RULER_H }}
            onPointerDown={(e) => {
              scrubbing.current = true;
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                /* ignore */
              }
              scrubTo(e.clientX);
            }}
            onPointerMove={(e) => {
              if (scrubbing.current) scrubTo(e.clientX);
            }}
            onPointerUp={() => {
              scrubbing.current = false;
            }}
            onPointerCancel={() => {
              scrubbing.current = false;
            }}
          >
            {ticks.map((tk) => (
              <div key={tk.t} className="tl-tick" style={{ left: tk.x }}>
                <span>{fmtDuration(tk.t)}</span>
              </div>
            ))}
          </div>

          <div
            className="tl-tracks"
            onPointerDown={(e) => {
              const el = e.target as HTMLElement;
              if (el.classList.contains('tl-track') || el.classList.contains('tl-tracks') || el.classList.contains('tl-inner')) {
                selectClip(null);
              }
            }}
          >
            {tracks.map((track) => (
              <div key={track.id} className={`tl-track tk-${track.kind}`} style={{ height: TRACK_H[track.kind] }}>
                {track.clips.map((clip) => (
                  <ClipView
                    key={clip.id}
                    clip={clip}
                    trackKind={track.kind}
                    pps={pps}
                    selected={clip.id === selectedClipId}
                    locked={!!track.locked}
                    snapTargets={snapTargets}
                    onSelect={(id) => selectClip(id)}
                    onDragStart={() => dragBegin()}
                    onDragEnd={() => dragEnd(clip.id)}
                    onMove={(newStart) => moveClip(clip.id, newStart)}
                    onTrim={(edge, orig, dt) => trimClip(clip.id, edge, orig, dt)}
                  />
                ))}
                {track.kind === 'video' &&
                  track.clips.map((clip, i) => {
                    const mc = clip as MediaClip;
                    if (i === 0 || !mc.transition || mc.transition.type === 'none') return null;
                    return (
                      <button
                        key={`tb-${clip.id}`}
                        className="trans-badge"
                        style={{ left: clip.start * pps - 12 }}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => {
                          selectClip(clip.id);
                          openTab('transitions');
                        }}
                        aria-label="Transition"
                      >
                        <Icon name="transition" size={11} />
                      </button>
                    );
                  })}
              </div>
            ))}
          </div>

          <div className="tl-playhead" ref={playheadRef}>
            <div className="tl-ph-grab" />
          </div>
        </div>
      </div>

      <div className="tl-tools">
        <button className="icon-btn sm" onClick={() => setZoom(0)} aria-label="Fit timeline" title="Fit">
          <span aria-hidden style={{ fontSize: 10, fontWeight: 800 }}>FIT</span>
        </button>
        <button className="icon-btn sm" onClick={() => zoomBy(1 / 1.6, pps)} aria-label="Zoom out">
          <Icon name="zoomOut" size={17} />
        </button>
        <button className="icon-btn sm" onClick={() => zoomBy(1.6, pps)} aria-label="Zoom in">
          <Icon name="zoomIn" size={17} />
        </button>
        <button className="icon-btn sm accent" onClick={() => openSheet('media')} aria-label="Add media">
          <Icon name="plus" size={18} />
        </button>
      </div>

      {videoTrack && videoTrack.clips.length === 0 && tracks.every((t) => t.clips.length === 0) && (
        <div className="tl-empty">
          <Icon name="plus" size={16} /> Tap + to add videos, photos & music
        </div>
      )}
    </div>
  );
}