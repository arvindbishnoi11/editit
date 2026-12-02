import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../state/store';
import { playback } from '../../engine/playback';
import { clamp, findClip, fmtTime, projectDuration } from '../../lib/helpers';
import { resolveRatio } from '../../lib/constants';
import { Icon } from '../Icons';

export function PreviewStage() {
  const project = useApp((s) => s.project);
  const playing = useApp((s) => s.playing);
  const loop = useApp((s) => s.loop);
  const guides = useApp((s) => s.guides);
  const selectedClipId = useApp((s) => s.selectedClipId);
  const toggleLoop = useApp((s) => s.toggleLoop);
  const openSheet = useApp((s) => s.openSheet);
  const updateSelectedText = useApp((s) => s.updateSelectedText);
  const updateSelectedSticker = useApp((s) => s.updateSelectedSticker);
  const dragBegin = useApp((s) => s.dragBegin);
  const dragEnd = useApp((s) => s.dragEnd);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const [canvasCss, setCanvasCss] = useState({ w: 0, h: 0 });
  const [isFull, setIsFull] = useState(false);

  useEffect(() => {
    const onFs = () => setIsFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void el.requestFullscreen?.().catch(() => undefined);
  };

  const duration = projectDuration(project);

  // attach canvas to the playback engine
  useEffect(() => {
    playback.attachCanvas(canvasRef.current);
    return () => playback.attachCanvas(null);
  }, []);

  // live timecode without react re-renders
  useEffect(() => {
    return playback.onTime((t) => {
      if (timeRef.current) timeRef.current.textContent = fmtTime(t);
    });
  }, []);

  // measure stage
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setStageSize({ w: e.contentRect.width, h: e.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // fit canvas css size to the stage while keeping the project ratio
  useEffect(() => {
    if (!project || stageSize.w < 10 || stageSize.h < 10) return;
    const base = resolveRatio(project.ratio, project.origW, project.origH);
    const scale = Math.min(stageSize.w / base.w, stageSize.h / base.h);
    setCanvasCss({ w: Math.floor(base.w * scale), h: Math.floor(base.h * scale) });
  }, [project, stageSize]);

  // re-render when ratio/source dims change
  useEffect(() => {
    playback.renderOnce();
  }, [project?.ratio, project?.origW, project?.origH, project?.bg.type, project?.bg.color]);

  // ---- overlay dragging for text/stickers ----
  const overlayDrag = useRef<{
    clipId: string;
    kind: 'text' | 'sticker';
    offX: number;
    offY: number;
    pointerId: number;
    pushed: boolean;
    startX: number;
    startY: number;
  } | null>(null);

  const relPos = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const el = overlayRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return null;
    return {
      x: clamp(((clientX - r.left) / r.width) * 2 - 1, -1, 1),
      y: clamp(((clientY - r.top) / r.height) * 2 - 1, -1, 1),
    };
  };

  const onOverlayDown = (e: React.PointerEvent) => {
    if (!e.isPrimary) return;
    const p = useApp.getState().project;
    const id = useApp.getState().selectedClipId;
    if (!p || !id) return;
    const clip = findClip(p, id);
    if (!clip || (clip.kind !== 'text' && clip.kind !== 'sticker')) return;
    const pos = relPos(e.clientX, e.clientY);
    if (!pos) return;
    overlayDrag.current = {
      clipId: id,
      kind: clip.kind,
      offX: clip.x - pos.x,
      offY: clip.y - pos.y,
      pointerId: e.pointerId,
      pushed: false,
      startX: e.clientX,
      startY: e.clientY,
    };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };

  const onOverlayMove = (e: React.PointerEvent) => {
    const d = overlayDrag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    if (!d.pushed) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 4) return;
      d.pushed = true;
      dragBegin();
    }
    const pos = relPos(e.clientX, e.clientY);
    if (!pos) return;
    if (d.kind === 'text') updateSelectedText({ x: pos.x + d.offX, y: pos.y + d.offY });
    else updateSelectedSticker({ x: pos.x + d.offX, y: pos.y + d.offY });
  };

  const onOverlayUp = (e: React.PointerEvent) => {
    const d = overlayDrag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    overlayDrag.current = null;
    if (d.pushed) dragEnd(d.clipId);
  };

  const selClip = project && selectedClipId ? findClip(project, selectedClipId) : null;
  const isOverlaySel = selClip?.kind === 'text' || selClip?.kind === 'sticker';

  const empty = duration <= 0.01;

  return (
    <div className="stage" ref={stageRef}>
      <div className="canvas-holder" style={{ width: canvasCss.w || undefined, height: canvasCss.h || undefined }}>
        <canvas ref={canvasRef} className="preview-canvas" />
        <div
          ref={overlayRef}
          className={`preview-overlay${isOverlaySel ? ' draggable' : ''}`}
          onPointerDown={onOverlayDown}
          onPointerMove={onOverlayMove}
          onPointerUp={onOverlayUp}
          onPointerCancel={onOverlayUp}
          onClick={() => {
            if (!isOverlaySel && !empty) playback.toggle();
          }}
        />
        {guides !== 'none' && <div className={`guides-overlay ${guides}`} aria-hidden />}
        {empty && (
          <div className="preview-empty">
            <div className="preview-empty-card">
              <Icon name="plus" size={26} />
              <strong>Add your first clip</strong>
              <button className="btn-primary" onClick={() => openSheet('media')}>
                Import videos, photos, music
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="stage-top">
        <span className="ratio-chip">{project?.ratio === 'orig' ? 'ORIGINAL' : project?.ratio}</span>
      </div>

      <div className="stage-controls">
        <button
          className="icon-btn sm"
          onClick={() => playback.seek(0)}
          disabled={empty}
          aria-label="Skip to start"
          title="Skip to start"
        >
          <span aria-hidden style={{ fontSize: 13, fontWeight: 800 }}>⏮</span>
        </button>
        <button className="play-btn" onClick={() => playback.toggle()} disabled={empty} aria-label="Play/Pause">
          <Icon name={playing ? 'pause' : 'play'} size={22} />
        </button>
        <div className="timecode">
          <span ref={timeRef}>0:00.0</span>
          <span className="tc-sep">/</span>
          <span className="tc-total">{fmtTime(duration)}</span>
        </div>
        <button className={`loop-btn${loop ? ' on' : ''}`} onClick={toggleLoop} aria-label="Loop">
          <Icon name="loop" size={18} />
        </button>
        <button
          className="icon-btn sm"
          onClick={() => playback.seek(Math.max(0, duration - 0.05))}
          disabled={empty}
          aria-label="Skip to end"
          title="Skip to end"
        >
          <span aria-hidden style={{ fontSize: 13, fontWeight: 800 }}>⏭</span>
        </button>
        <button
          className={`icon-btn sm${isFull ? ' accent' : ''}`}
          onClick={toggleFullscreen}
          aria-label="Fullscreen preview"
          title="Fullscreen"
        >
          <span aria-hidden style={{ fontSize: 14 }}>{isFull ? '🗗' : '⛶'}</span>
        </button>
      </div>
    </div>
  );
}