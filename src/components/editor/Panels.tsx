import { useMemo, useState } from 'react';
import { useApp } from '../../state/store';
import { engine } from '../../engine/media';
import { clipLen, findClip, projectDuration } from '../../lib/helpers';
import {
  BG_COLORS,
  BLENDS,
  FILTER_PRESETS,
  FONT_FACES,
  MOTIONS,
  STICKER_ANIMS,
  STICKER_EMOJIS,
  TEXT_ANIMS,
  TEXT_COLORS,
  TRANSITIONS,
  VIDEO_FX,
  VOICE_FX,
  filterCssString,
  resolveFilterParams,
  resolveRatio,
} from '../../lib/constants';
import { Icon } from '../Icons';
import { ActionBtn, ChipGrid, ColorRow, Hint, Segmented, Slider, ToggleRow } from '../common/Controls';
import {
  PreviewCanvas,
  fxPreviewDraw,
  motionPreviewDraw,
  stickerAnimPreviewDraw,
  textAnimPreviewDraw,
  transitionPreviewDraw,
  voiceFxPreviewDraw,
} from '../common/PreviewCanvas';
import type { AudioClip, Clip, MediaClip, StickerClip, TextClip, TextStyle, TransitionType, VoiceFx } from '../../lib/types';

function useSelClip(): Clip | null {
  const project = useApp((s) => s.project);
  const selectedClipId = useApp((s) => s.selectedClipId);
  return useMemo(
    () => (project && selectedClipId ? findClip(project, selectedClipId) : null),
    [project, selectedClipId]
  );
}

// ================= EDIT =================

function clipOpacity(c: Clip): number {
  if (c.kind === 'video' || c.kind === 'image') return (c as MediaClip).opacity ?? 1;
  if (c.kind === 'sticker') return (c as StickerClip).opacity ?? 1;
  if (c.kind === 'text') return (c as TextClip).style.opacity ?? 1;
  return 1;
}

export function EditPanel() {
  const clip = useSelClip();
  const project = useApp((s) => s.project);
  const duplicateSelected = useApp((s) => s.duplicateSelected);
  const splitAllAtPlayhead = useApp((s) => s.splitAllAtPlayhead);
  const freezeFrame = useApp((s) => s.freezeFrame);
  const resetClipCustom = useApp((s) => s.resetClipCustom);
  const setCoverFromFrame = useApp((s) => s.setCoverFromFrame);
  const haptics = useApp((s) => s.haptics);
  const setHaptics = useApp((s) => s.setHaptics);
  const setOpacity = useApp((s) => s.setOpacity);
  const setBlend = useApp((s) => s.setBlend);
  const setReframe = useApp((s) => s.setReframe);
  const dragBegin = useApp((s) => s.dragBegin);
  const dragEnd = useApp((s) => s.dragEnd);
  const splitSelected = useApp((s) => s.splitSelected);
  const deleteSelected = useApp((s) => s.deleteSelected);
  const rotate90 = useApp((s) => s.rotate90);
  const flip = useApp((s) => s.flip);
  const resetTransform = useApp((s) => s.resetTransform);
  const openSheet = useApp((s) => s.openSheet);
  const openTab = useApp((s) => s.openTab);
  const undo = useApp((s) => s.undo);
  const redo = useApp((s) => s.redo);
  const canUndo = useApp((s) => s.historyPast.length > 0);
  const canRedo = useApp((s) => s.historyFuture.length > 0);

  if (!clip) {
    const dur = projectDuration(project);
    const count = project?.tracks.reduce((n, t) => n + t.clips.length, 0) ?? 0;
    return (
      <div className="panel">
        <div className="info-card">
          <div>
            <strong>{count}</strong>
            <span>clips</span>
          </div>
          <div>
            <strong>{dur.toFixed(1)}s</strong>
            <span>duration</span>
          </div>
          <div>
            <strong>{project?.ratio === 'orig' ? 'ORIG' : project?.ratio}</strong>
            <span>canvas</span>
          </div>
        </div>
        <Hint>Tap a clip on the timeline to edit it. Drag clips to reorder, pull the edges to trim.</Hint>
        <div className="panel-actions">
          <ActionBtn icon="plus" label="Add media" primary onClick={() => openSheet('media')} />
          <ActionBtn icon="undo" label="Undo" onClick={undo} disabled={!canUndo} />
          <ActionBtn icon="redo" label="Redo" onClick={redo} disabled={!canRedo} />
        </div>
        <div className="panel-actions">
          <ActionBtn icon="photo" label="Set cover from frame" onClick={() => void setCoverFromFrame()} />
          <ActionBtn icon="scissors" label="Split all at playhead" onClick={splitAllAtPlayhead} />
        </div>
        <ToggleRow label="Haptic feedback" value={haptics} onChange={(v) => setHaptics(v)} />
      </div>
    );
  }

  const isMedia = clip.kind === 'video' || clip.kind === 'image';

  return (
    <div className="panel">
      <p className="panel-sub">
        {clip.kind === 'video'
          ? 'Video clip'
          : clip.kind === 'image'
            ? 'Photo'
            : clip.kind === 'audio'
              ? 'Audio clip'
              : clip.kind === 'text'
                ? 'Text layer'
                : 'Sticker'}
      </p>
      <div className="action-grid">
        <ActionBtn icon="scissors" label="Split" onClick={splitSelected} primary />
        <ActionBtn icon="trash" label="Delete" onClick={deleteSelected} danger />
        {isMedia && <ActionBtn icon="rotate" label="Rotate 90°" onClick={rotate90} />}
        {isMedia && <ActionBtn icon="flipH" label="Flip H" onClick={() => flip('h')} />}
        {isMedia && <ActionBtn icon="flipV" label="Flip V" onClick={() => flip('v')} />}
        {isMedia && <ActionBtn icon="reset" label="Reset" onClick={resetTransform} />}
        {clip.kind === 'text' && <ActionBtn icon="edit" label="Style text" onClick={() => openTab('text')} primary />}
        {clip.kind === 'text' && <ActionBtn icon="speed" label="Duration" onClick={() => openTab('text')} />}
        {clip.kind === 'sticker' && <ActionBtn icon="speed" label="Size" onClick={() => openTab('stickers')} />}
        <ActionBtn icon="copy" label="Duplicate" onClick={duplicateSelected} />
        {clip.kind === 'video' && <ActionBtn icon="photo" label="Freeze frame" onClick={freezeFrame} />}
        {(clip.kind === 'video' || clip.kind === 'image') && (
          <ActionBtn icon="reset" label="Reset custom" onClick={resetClipCustom} />
        )}
      </div>

      <span className="field-label">Opacity</span>
      <Slider
        label="Clip opacity"
        value={clipOpacity(clip)}
        min={0}
        max={1}
        step={0.01}
        onChange={setOpacity}
        onBegin={dragBegin}
        onEnd={() => dragEnd(clip.id)}
        format={(v) => `${Math.round(v * 100)}%`}
      />

      {isMedia && (
        <>
          <span className="field-label">Reframe</span>
          <Slider
            label="Zoom"
            value={(clip as MediaClip).zoom ?? 1}
            min={0.5}
            max={4}
            step={0.01}
            onChange={(v) => setReframe({ zoom: v })}
            onBegin={dragBegin}
            onEnd={() => dragEnd(clip.id)}
            format={(v) => `${v.toFixed(2)}×`}
          />
          <Slider
            label="Position X"
            value={(clip as MediaClip).panX ?? 0}
            min={-0.5}
            max={0.5}
            step={0.005}
            onChange={(v) => setReframe({ panX: v })}
            onBegin={dragBegin}
            onEnd={() => dragEnd(clip.id)}
            format={(v) => `${Math.round(v * 100)}%`}
          />
          <Slider
            label="Position Y"
            value={(clip as MediaClip).panY ?? 0}
            min={-0.5}
            max={0.5}
            step={0.005}
            onChange={(v) => setReframe({ panY: v })}
            onBegin={dragBegin}
            onEnd={() => dragEnd(clip.id)}
            format={(v) => `${Math.round(v * 100)}%`}
          />

          <span className="field-label">Blend mode</span>
          <div className="chip-grid">
            {BLENDS.map((b) => {
              const cur = (clip as MediaClip).blend ?? 'normal';
              return (
                <button
                  key={b.key}
                  type="button"
                  className={`chip${cur === b.key ? ' active' : ''}`}
                  onClick={() => {
                    dragBegin();
                    setBlend(b.key as NonNullable<MediaClip['blend']>);
                    dragEnd(clip.id);
                  }}
                >
                  {b.label}
                </button>
              );
            })}
          </div>
          <Hint>Blend modes mix this clip with the layers below it — try Screen on light backgrounds.</Hint>
        </>
      )}
    </div>
  );
}

// ================= AUDIO =================

/** app-wide preview speaker volume (monitor bus) */
function PreviewVolume() {
  const [v, setV] = useState(() => 1);
  return (
    <Slider
      label="Preview volume"
      value={v}
      min={0}
      max={1}
      step={0.01}
      onChange={(nv) => {
        setV(nv);
        engine.setMonitorVolume(nv);
      }}
      format={(nv) => `${Math.round(nv * 100)}%`}
    />
  );
}

export function AudioPanel() {
  const clip = useSelClip();
  const setVolume = useApp((s) => s.setVolume);
  const setMuted = useApp((s) => s.setMuted);
  const setFadeIn = useApp((s) => s.setFadeIn);
  const setFadeOut = useApp((s) => s.setFadeOut);
  const setVoiceFx = useApp((s) => s.setVoiceFx);
  const setEq = useApp((s) => s.setEq);
  const dragBegin = useApp((s) => s.dragBegin);
  const dragEnd = useApp((s) => s.dragEnd);
  const openSheet = useApp((s) => s.openSheet);

  if (!clip || (clip.kind !== 'audio' && clip.kind !== 'video')) {
    return (
      <div className="panel">
        <Hint>Select an audio clip or a video clip to control its sound.</Hint>
        <div className="panel-actions">
          <ActionBtn icon="music" label="Add music" primary onClick={() => openSheet('media')} />
        </div>
        <PreviewVolume />
      </div>
    );
  }

  const isVideo = clip.kind === 'video';
  const curVoice = (clip as AudioClip | MediaClip).voiceFx ?? 'none';
  const tapVolume = (v: number) => {
    dragBegin();
    setVolume(v);
    dragEnd(clip.id);
  };
  const tapFade = (fn: () => void) => {
    dragBegin();
    fn();
    dragEnd(clip.id);
  };

  return (
    <div className="panel">
      <Slider
        label={isVideo ? 'Video sound' : 'Volume'}
        value={clip.volume}
        min={0}
        max={2}
        step={0.01}
        onChange={setVolume}
        onBegin={dragBegin}
        onEnd={() => dragEnd(clip.id)}
        format={(v) => `${Math.round(v * 100)}%`}
      />
      {isVideo && (
        <ToggleRow label="Original sound" value={!clip.muted} onChange={(v) => setMuted(!v)} />
      )}
      <div className="chip-grid">
        {[0, 0.5, 1, 1.5, 2].map((v) => (
          <button
            key={v}
            type="button"
            className={`chip${Math.abs(clip.volume - v) < 0.005 ? ' active' : ''}`}
            onClick={() => tapVolume(v)}
          >
            {v === 0 ? 'Mute' : `${Math.round(v * 100)}%`}
          </button>
        ))}
      </div>
      <Slider
        label="Fade in"
        value={clip.fadeIn ?? 0}
        min={0}
        max={3}
        step={0.05}
        onChange={setFadeIn}
        onBegin={dragBegin}
        onEnd={() => dragEnd(clip.id)}
        format={(v) => `${v.toFixed(1)}s`}
      />
      <Slider
        label="Fade out"
        value={clip.fadeOut ?? 0}
        min={0}
        max={3}
        step={0.05}
        onChange={setFadeOut}
        onBegin={dragBegin}
        onEnd={() => dragEnd(clip.id)}
        format={(v) => `${v.toFixed(1)}s`}
      />

      <span className="field-label">Quick fades</span>
      <div className="chip-grid">
        {[0.5, 1, 2].map((f) => (
          <button
            key={`fi${f}`}
            type="button"
            className={`chip${Math.abs((clip.fadeIn ?? 0) - f) < 0.01 ? ' active' : ''}`}
            onClick={() => tapFade(() => setFadeIn(f))}
          >
            In {f}s
          </button>
        ))}
        {[0.5, 1, 2].map((f) => (
          <button
            key={`fo${f}`}
            type="button"
            className={`chip${Math.abs((clip.fadeOut ?? 0) - f) < 0.01 ? ' active' : ''}`}
            onClick={() => tapFade(() => setFadeOut(f))}
          >
            Out {f}s
          </button>
        ))}
      </div>

      <span className="field-label">Voice effect</span>
      <div className="fx-grid">
        {VOICE_FX.map((v) => (
          <button
            key={v.key}
            type="button"
            className={`fx-card${curVoice === v.key ? ' active' : ''}`}
            onClick={() => {
              dragBegin();
              setVoiceFx(v.key as VoiceFx);
              dragEnd(clip.id);
            }}
          >
            <PreviewCanvas
              w={64}
              h={30}
              className="fx-pv"
              draw={(ctx, cw, ch, t) => voiceFxPreviewDraw(ctx, cw, ch, t, v.key)}
            />
            <span className="fx-label">{v.label}</span>
          </button>
        ))}
      </div>
      {curVoice !== 'none' && <Hint>Play the clip to hear the {VOICE_FX.find((v) => v.key === curVoice)?.label} effect.</Hint>}

      <span className="field-label">Equalizer</span>
      <Slider
        label="Bass"
        value={(clip as AudioClip | MediaClip).bass ?? 0}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) => setEq({ bass: v })}
        onBegin={dragBegin}
        onEnd={() => dragEnd(clip.id)}
        format={(v) => `${Math.round(v * 100)}%`}
      />
      <Slider
        label="Treble"
        value={(clip as AudioClip | MediaClip).treble ?? 0}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) => setEq({ treble: v })}
        onBegin={dragBegin}
        onEnd={() => dragEnd(clip.id)}
        format={(v) => `${Math.round(v * 100)}%`}
      />
    </div>
  );
}

// ================= TEXT =================

const TEXT_PRESETS: { key: string; label: string; style: Partial<TextStyle>; anim: TextClip['anim'] }[] = [
  { key: 'classic', label: 'Classic', style: { color: '#FFFFFF', bg: 'none', bold: true, italic: false, shadow: true, outline: false, size: 7 }, anim: 'rise' },
  { key: 'neon', label: 'Neon', style: { color: '#19E5A0', bg: 'none', bold: true, shadow: true, outline: false, size: 8 }, anim: 'pop' },
  { key: 'cinema', label: 'Cinema', style: { color: '#FFFFFF', bg: 'solid', bgColor: '#000000', bold: false, shadow: false, outline: false, size: 5.5 }, anim: 'fade' },
  { key: 'minimal', label: 'Minimal', style: { color: '#FFFFFF', bg: 'none', bold: false, italic: false, shadow: false, outline: false, size: 4.5 }, anim: 'fade' },
  { key: 'pop', label: 'Pop', style: { color: '#FF5470', bg: 'none', bold: true, shadow: true, outline: false, size: 9 }, anim: 'bounce' },
  { key: 'retro', label: 'Retro', style: { color: '#FFD166', bg: 'box', bgColor: '#3A1040', bold: true, shadow: false, outline: true, size: 7.5 }, anim: 'swing' },
];

export function TextPanel() {
  const clip = useSelClip();
  const addText = useApp((s) => s.addText);
  const update = useApp((s) => s.updateSelectedText);
  const deleteSelected = useApp((s) => s.deleteSelected);
  const dragBegin = useApp((s) => s.dragBegin);
  const dragEnd = useApp((s) => s.dragEnd);

  if (!clip || clip.kind !== 'text') {
    return (
      <div className="panel">
        <Hint>Add titles, captions and subtitles. Drag text on the preview to move it.</Hint>
        <div className="panel-actions">
          <ActionBtn icon="plus" label="Add text" primary onClick={addText} />
        </div>
      </div>
    );
  }

  const tc = clip as TextClip;
  const st = tc.style;
  const tap = (fn: () => void) => {
    dragBegin();
    fn();
    dragEnd();
  };

  return (
    <div className="panel">
      <textarea
        className="text-area"
        rows={2}
        value={tc.text}
        placeholder="Your text…"
        onFocus={dragBegin}
        onBlur={() => dragEnd(tc.id)}
        onChange={(e) => update({ text: e.target.value })}
      />

      <Slider
        label="Size"
        value={st.size}
        min={3}
        max={18}
        step={0.1}
        onChange={(v) => update({ style: { size: v } })}
        onBegin={dragBegin}
        onEnd={() => dragEnd(tc.id)}
        format={(v) => v.toFixed(1)}
      />
      <Slider
        label="Duration"
        value={tc.len}
        min={0.5}
        max={15}
        step={0.1}
        onChange={(v) => update({ len: v })}
        onBegin={dragBegin}
        onEnd={() => dragEnd(tc.id)}
        format={(v) => `${v.toFixed(1)}s`}
      />

      <span className="field-label">Color</span>
      <ColorRow colors={TEXT_COLORS} value={st.color} onSelect={(c) => tap(() => update({ style: { color: c } }))} allowCustom />

      <span className="field-label">Background</span>
      <Segmented
        options={[
          { key: 'none', label: 'None' },
          { key: 'box', label: 'Box' },
          { key: 'solid', label: 'Bar' },
        ]}
        value={st.bg}
        onChange={(v) => tap(() => update({ style: { bg: v } }))}
      />
      {st.bg !== 'none' && (
        <ColorRow
          colors={TEXT_COLORS}
          value={st.bgColor}
          onSelect={(c) => tap(() => update({ style: { bgColor: c } }))}
          allowCustom
        />
      )}

      <span className="field-label">Font</span>
      <div className="chip-grid">
        {FONT_FACES.map((f) => (
          <button
            key={f.key}
            type="button"
            className={`chip${st.font === f.key ? ' active' : ''}`}
            style={{ fontFamily: f.css }}
            onClick={() => tap(() => update({ style: { font: f.key } }))}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="row-2">
        <Segmented
          options={[
            { key: 'left', label: 'L' },
            { key: 'center', label: 'C' },
            { key: 'right', label: 'R' },
          ]}
          value={st.align}
          onChange={(v) => tap(() => update({ style: { align: v } }))}
        />
        <div className="row-2-btns">
          <button
            type="button"
            className={`chip mini${st.bold ? ' active' : ''}`}
            onClick={() => tap(() => update({ style: { bold: !st.bold } }))}
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            className={`chip mini${st.italic ? ' active' : ''}`}
            onClick={() => tap(() => update({ style: { italic: !st.italic } }))}
          >
            <em>I</em>
          </button>
        </div>
      </div>

      <span className="field-label">Quick position</span>
      <div className="chip-grid">
        {(
          [
            { key: 'top', label: 'Top', y: -0.6 },
            { key: 'center', label: 'Center', y: 0 },
            { key: 'bottom', label: 'Bottom', y: 0.6 },
          ] as const
        ).map((o) => (
          <button
            key={o.key}
            type="button"
            className={`chip${Math.abs(tc.y - o.y) < 0.05 ? ' active' : ''}`}
            onClick={() => tap(() => update({ y: o.y }))}
          >
            {o.label}
          </button>
        ))}
      </div>

      <span className="field-label">Style presets</span>
      <ChipGrid
        options={TEXT_PRESETS}
        value={null}
        onSelect={(k) => {
          const preset = TEXT_PRESETS.find((x) => x.key === k);
          if (preset) tap(() => update({ style: preset.style, anim: preset.anim }));
        }}
      />

      <span className="field-label">Animation</span>
      <div className="fx-grid">
        {TEXT_ANIMS.map((a) => (
          <button
            key={a.key}
            type="button"
            className={`fx-card${tc.anim === a.key ? ' active' : ''}`}
            onClick={() => tap(() => update({ anim: a.key as TextClip['anim'] }))}
          >
            <PreviewCanvas
              w={64}
              h={34}
              className="fx-pv"
              draw={(ctx, cw, ch, t) => textAnimPreviewDraw(ctx, cw, ch, t, a.key)}
            />
            <span className="fx-label">{a.label}</span>
          </button>
        ))}
      </div>

      <span className="field-label">Advanced</span>
      <Slider
        label="Opacity"
        value={st.opacity ?? 1}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) => update({ style: { opacity: v } })}
        onBegin={dragBegin}
        onEnd={() => dragEnd(tc.id)}
        format={(v) => `${Math.round(v * 100)}%`}
      />
      <Slider
        label="Rotation"
        value={st.rotation ?? 0}
        min={-180}
        max={180}
        step={1}
        onChange={(v) => update({ style: { rotation: v } })}
        onBegin={dragBegin}
        onEnd={() => dragEnd(tc.id)}
        format={(v) => `${Math.round(v)}°`}
      />
      <Slider
        label="Letter spacing"
        value={st.letterSpacing ?? 0}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) => update({ style: { letterSpacing: v } })}
        onBegin={dragBegin}
        onEnd={() => dragEnd(tc.id)}
        format={(v) => v.toFixed(2)}
      />
      <Slider
        label="Line height"
        value={st.lineHeight ?? 1.28}
        min={1}
        max={2.2}
        step={0.02}
        onChange={(v) => update({ style: { lineHeight: v } })}
        onBegin={dragBegin}
        onEnd={() => dragEnd(tc.id)}
        format={(v) => v.toFixed(2)}
      />

      <ToggleRow label="Shadow" value={st.shadow} onChange={(v) => tap(() => update({ style: { shadow: v } }))} />
      <ToggleRow label="Outline" value={st.outline} onChange={(v) => tap(() => update({ style: { outline: v } }))} />

      <div className="panel-actions">
        <ActionBtn icon="trash" label="Delete text" onClick={deleteSelected} danger />
      </div>
    </div>
  );
}

// ================= STICKERS =================

export function StickerPanel() {
  const clip = useSelClip();
  const addSticker = useApp((s) => s.addSticker);
  const update = useApp((s) => s.updateSelectedSticker);
  const deleteSelected = useApp((s) => s.deleteSelected);
  const dragBegin = useApp((s) => s.dragBegin);
  const dragEnd = useApp((s) => s.dragEnd);

  const selected = clip && clip.kind === 'sticker' ? (clip as StickerClip) : null;

  return (
    <div className="panel">
      {selected ? (
        <>
          <div className="sticker-selected">
            <span className="sticker-preview">{selected.emoji}</span>
            <Slider
              label="Size"
              value={selected.size}
              min={4}
              max={60}
              step={0.5}
              onChange={(v) => update({ size: v })}
              onBegin={dragBegin}
              onEnd={() => dragEnd(selected.id)}
              format={(v) => `${Math.round(v)}`}
            />
            <Slider
              label="Rotate"
              value={selected.rotation}
              min={-180}
              max={180}
              step={1}
              onChange={(v) => update({ rotation: v })}
              onBegin={dragBegin}
              onEnd={() => dragEnd(selected.id)}
              format={(v) => `${Math.round(v)}°`}
            />
            <Slider
              label="Duration"
              value={selected.len}
              min={0.5}
              max={15}
              step={0.1}
              onChange={(v) => update({ len: v })}
              onBegin={dragBegin}
              onEnd={() => dragEnd(selected.id)}
              format={(v) => `${v.toFixed(1)}s`}
            />
            <span className="field-label">Quick position</span>
            <div className="chip-grid">
              {(
                [
                  { key: 'top', label: 'Top', x: 0, y: -0.6 },
                  { key: 'center', label: 'Center', x: 0, y: 0 },
                  { key: 'bottom', label: 'Bottom', x: 0, y: 0.6 },
                  { key: 'left', label: 'Left', x: -0.6, y: 0 },
                  { key: 'right', label: 'Right', x: 0.6, y: 0 },
                ] as const
              ).map((o) => (
                <button
                  key={o.key}
                  type="button"
                  className={`chip${Math.abs(selected.x - o.x) < 0.05 && Math.abs(selected.y - o.y) < 0.05 ? ' active' : ''}`}
                  onClick={() => {
                    dragBegin();
                    update({ x: o.x, y: o.y });
                    dragEnd(selected.id);
                  }}
                >
                  {o.label}
                </button>
              ))}
            </div>
            <Slider
              label="Opacity"
              value={selected.opacity ?? 1}
              min={0}
              max={1}
              step={0.01}
              onChange={(v) => update({ opacity: v })}
              onBegin={dragBegin}
              onEnd={() => dragEnd(selected.id)}
              format={(v) => `${Math.round(v * 100)}%`}
            />
            <span className="field-label">Animation</span>
            <div className="fx-grid">
              {STICKER_ANIMS.map((a) => (
                <button
                  key={a.key}
                  type="button"
                  className={`fx-card${(selected.anim ?? 'none') === a.key ? ' active' : ''}`}
                  onClick={() => {
                    dragBegin();
                    update({ anim: a.key as StickerClip['anim'] });
                    dragEnd(selected.id);
                  }}
                >
                  <PreviewCanvas
                    w={48}
                    h={40}
                    className="fx-pv"
                    draw={(ctx, cw, ch, t) => stickerAnimPreviewDraw(ctx, cw, ch, t, a.key)}
                  />
                  <span className="fx-label">{a.label}</span>
                </button>
              ))}
            </div>
            <Hint>Drag the sticker on the preview to move it.</Hint>
            <div className="panel-actions">
              <ActionBtn icon="trash" label="Delete" onClick={deleteSelected} danger />
            </div>
          </div>
          <span className="field-label">Change sticker</span>
        </>
      ) : (
        <Hint>Tap an emoji to add it at the playhead. Drag it on the preview to position.</Hint>
      )}
      <div className="emoji-grid">
        {STICKER_EMOJIS.map((e, i) => (
          <button key={`${e}-${i}`} type="button" className="emoji-btn" onClick={() => addSticker(e)}>
            {e}
          </button>
        ))}
      </div>
    </div>
  );
}

// ================= FILTERS =================

export function FilterPanel() {
  const clip = useSelClip();
  const project = useApp((s) => s.project);
  const setPreset = useApp((s) => s.setFilterPreset);
  const setIntensity = useApp((s) => s.setFilterIntensity);
  const setAdjust = useApp((s) => s.setFilterAdjust);
  const clearFilter = useApp((s) => s.clearFilter);
  const addCustomFilter = useApp((s) => s.addCustomFilter);
  const applyFilterToAll = useApp((s) => s.applyFilterToAll);
  const applyCustomFilter = useApp((s) => s.applyCustomFilter);
  const deleteCustomFilter = useApp((s) => s.deleteCustomFilter);
  const dragBegin = useApp((s) => s.dragBegin);
  const dragEnd = useApp((s) => s.dragEnd);
  const [cfName, setCfName] = useState('');

  if (!clip || (clip.kind !== 'video' && clip.kind !== 'image')) {
    return (
      <div className="panel">
        <Hint>Select a video or photo clip to apply filters.</Hint>
      </div>
    );
  }

  const mc = clip as MediaClip;
  const asset = engine.getAsset(mc.assetId);
  const poster = asset?.poster;
  const f = mc.filter;
  const intensity = f?.intensity ?? 0;
  const params = f?.params ?? {};

  return (
    <div className="panel">
      <div className="filter-carousel">
        {FILTER_PRESETS.map((p) => {
          const active = (f?.preset ?? 'none') === p.key;
          const css =
            p.key === 'none'
              ? 'none'
              : filterCssString(resolveFilterParams(p.key, Math.max(intensity, 0.9), {}));
          return (
            <button
              key={p.key}
              type="button"
              className={`filter-card${active ? ' active' : ''}`}
              onClick={() => setPreset(p.key)}
            >
              <span
                className="filter-thumb"
                style={
                  poster
                    ? { backgroundImage: `url(${poster})`, filter: css }
                    : { background: 'linear-gradient(135deg,#1b212d,#12151d)', filter: css }
                }
              >
                {!poster && <Icon name="film" size={16} />}
              </span>
              <span className="filter-label">{p.label}</span>
            </button>
          );
        })}
      </div>

      <Slider
        label="Intensity"
        value={intensity}
        min={0}
        max={1}
        step={0.01}
        onChange={setIntensity}
        onBegin={dragBegin}
        onEnd={() => dragEnd(mc.id)}
        format={(v) => `${Math.round(v * 100)}%`}
      />

      <span className="field-label">Adjust</span>
      <Slider
        label="Brightness"
        value={params.brightness ?? 1}
        min={0.4}
        max={1.6}
        step={0.01}
        onChange={(v) => setAdjust('brightness', v)}
        onBegin={dragBegin}
        onEnd={() => dragEnd(mc.id)}
        format={(v) => v.toFixed(2)}
      />
      <Slider
        label="Contrast"
        value={params.contrast ?? 1}
        min={0.4}
        max={1.6}
        step={0.01}
        onChange={(v) => setAdjust('contrast', v)}
        onBegin={dragBegin}
        onEnd={() => dragEnd(mc.id)}
        format={(v) => v.toFixed(2)}
      />
      <Slider
        label="Saturation"
        value={params.saturate ?? 1}
        min={0}
        max={2}
        step={0.01}
        onChange={(v) => setAdjust('saturate', v)}
        onBegin={dragBegin}
        onEnd={() => dragEnd(mc.id)}
        format={(v) => v.toFixed(2)}
      />
      <Slider
        label="Tint"
        value={params.hue ?? 0}
        min={-60}
        max={60}
        step={1}
        onChange={(v) => setAdjust('hue', v)}
        onBegin={dragBegin}
        onEnd={() => dragEnd(mc.id)}
        format={(v) => `${Math.round(v)}°`}
      />

      <span className="field-label">My filters</span>
      {(project?.customFilters?.length ?? 0) > 0 && (
        <div className="filter-carousel">
          {project!.customFilters!.map((cf) => {
            const active = f?.preset === 'custom';
            return (
              <button
                key={cf.id}
                type="button"
                className={`filter-card${active ? ' active' : ''}`}
                onClick={() => applyCustomFilter(cf.id)}
              >
                <span
                  className="filter-thumb"
                  style={
                    poster
                      ? { backgroundImage: `url(${poster})`, filter: filterCssString(cf.params) }
                      : { background: 'linear-gradient(135deg,#1b212d,#12151d)', filter: filterCssString(cf.params) }
                  }
                >
                  {!poster && <Icon name="filter" size={16} />}
                </span>
                <span className="filter-label">{cf.name}</span>
                <span
                  className="cf-delete"
                  role="button"
                  tabIndex={-1}
                  aria-label={`Delete ${cf.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteCustomFilter(cf.id);
                  }}
                >
                  ×
                </span>
              </button>
            );
          })}
        </div>
      )}
      <div className="save-filter-row">
        <input
          className="text-input"
          value={cfName}
          maxLength={24}
          placeholder="Save current look as…"
          onChange={(e) => setCfName(e.target.value)}
        />
        <button
          type="button"
          className="chip"
          onClick={() => {
            const cur = resolveFilterParams(f?.preset ?? 'none', Math.max(intensity, 0.999), params);
            addCustomFilter(cfName, cur);
            setCfName('');
          }}
        >
          Save
        </button>
      </div>
      <Hint>Tune Adjust sliders to create your own look, then save it — reuse it on any clip.</Hint>

      <div className="panel-actions">
        <ActionBtn icon="reset" label="Reset filters" onClick={clearFilter} />
        <ActionBtn icon="copy" label="Apply to all clips" onClick={applyFilterToAll} />
      </div>
    </div>
  );
}

// ================= SPEED =================

const SPEED_CHIPS = [0.1, 0.2, 0.25, 0.33, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 5];

export function SpeedPanel() {
  const clip = useSelClip();
  const setSpeed = useApp((s) => s.setSpeed);
  const applySpeedToAll = useApp((s) => s.applySpeedToAll);
  const dragBegin = useApp((s) => s.dragBegin);
  const dragEnd = useApp((s) => s.dragEnd);

  if (!clip || (clip.kind !== 'video' && clip.kind !== 'image')) {
    return (
      <div className="panel">
        <Hint>Select a video or photo clip to change its speed.</Hint>
      </div>
    );
  }

  const mc = clip as MediaClip;
  const speed = mc.speed || 1;
  const curLen = clipLen(mc);
  const srcLen = mc.out - mc.in;

  const tap = (fn: () => void) => {
    dragBegin();
    fn();
    dragEnd();
  };

  return (
    <div className="panel">
      <div className="speed-readout">
        <strong>{speed.toFixed(2)}×</strong>
        <span>
          {srcLen.toFixed(1)}s source → {curLen.toFixed(1)}s on timeline
        </span>
      </div>
      <div className="chip-grid">
        {SPEED_CHIPS.map((v) => (
          <button
            key={v}
            type="button"
            className={`chip${Math.abs(speed - v) < 0.005 ? ' active' : ''}`}
            onClick={() => tap(() => setSpeed(v))}
          >
            {v}×
          </button>
        ))}
      </div>
      <Slider
        label="Speed"
        value={speed}
        min={0.1}
        max={5}
        step={0.05}
        onChange={setSpeed}
        onBegin={dragBegin}
        onEnd={() => dragEnd(mc.id)}
        format={(v) => `${v.toFixed(2)}×`}
      />
      <div className="panel-actions">
        <ActionBtn icon="copy" label="Apply speed to all clips" onClick={applySpeedToAll} />
      </div>
      <Hint>
        {speed < 0.5 ? 'Slow motion — great for B-roll and moments.' : speed > 1.5 ? 'Time-lapse speed.' : 'Normal speed.'}
      </Hint>
    </div>
  );
}

// ================= MOTION (camera moves + per-clip effects) =================

export function MotionPanel() {
  const clip = useSelClip();
  const setMotion = useApp((s) => s.setMotion);
  const toggleClipFx = useApp((s) => s.toggleClipFx);
  const setFxAmount = useApp((s) => s.setFxAmount);
  const clearClipFx = useApp((s) => s.clearClipFx);
  const applyMotionFxToAll = useApp((s) => s.applyMotionFxToAll);
  const dragBegin = useApp((s) => s.dragBegin);
  const dragEnd = useApp((s) => s.dragEnd);

  const mc = clip && (clip.kind === 'video' || clip.kind === 'image') ? (clip as MediaClip) : null;

  if (!mc) {
    return (
      <div className="panel">
        <Hint>Select a video or image clip to add camera motion and effects.</Hint>
      </div>
    );
  }

  const curMotion = mc.motion ?? 'none';
  const fxList = mc.fx ?? [];
  const tap = (fn: () => void) => {
    dragBegin();
    fn();
    dragEnd(mc.id);
  };

  return (
    <div className="panel">
      <span className="field-label">Camera motion</span>
      <div className="fx-grid">
        {MOTIONS.map((m) => (
          <button
            key={m.key}
            type="button"
            className={`fx-card${curMotion === m.key ? ' active' : ''}`}
            onClick={() => tap(() => setMotion(m.key as NonNullable<MediaClip['motion']>))}
          >
            <PreviewCanvas
              w={64}
              h={40}
              className="fx-pv"
              draw={(ctx, cw, ch, t) => motionPreviewDraw(ctx, cw, ch, t, m.key)}
            />
            <span className="fx-label">{m.label}</span>
          </button>
        ))}
      </div>

      <span className="field-label">Effects &amp; particles</span>
      <div className="fx-grid">
        {VIDEO_FX.map((f) => {
          const on = fxList.find((x) => x.key === f.key);
          return (
            <button
              key={f.key}
              type="button"
              className={`fx-card${on ? ' active' : ''}`}
              onClick={() => tap(() => toggleClipFx(f.key))}
            >
              <PreviewCanvas
                w={64}
                h={40}
                className="fx-pv"
                draw={(ctx, cw, ch, t) => fxPreviewDraw(ctx, cw, ch, t, f.key)}
              />
              <span className="fx-label">{f.label}</span>
            </button>
          );
        })}
      </div>

      {fxList.length > 0 && (
        <>
          <span className="field-label">Intensity</span>
          {fxList.map((f) => {
            const def = VIDEO_FX.find((v) => v.key === f.key);
            return (
              <Slider
                key={f.key}
                label={def?.label ?? f.key}
                value={f.amount}
                min={0.05}
                max={1}
                step={0.01}
                onChange={(v) => setFxAmount(f.key, v)}
                onBegin={dragBegin}
                onEnd={() => dragEnd(mc.id)}
                format={(v) => `${Math.round(v * 100)}%`}
              />
            );
          })}
          <div className="panel-actions">
            <ActionBtn icon="trash" label="Clear all effects" onClick={clearClipFx} danger />
          </div>
          <div className="panel-actions">
            <ActionBtn icon="copy" label="Apply motion & FX to all" onClick={applyMotionFxToAll} />
          </div>
        </>
      )}
      <Hint>Effects apply to this clip only — scrub or play to preview them.</Hint>
    </div>
  );
}

// ================= TRANSITIONS =================

export function TransitionPanel() {
  const clip = useSelClip();
  const project = useApp((s) => s.project);
  const setTransition = useApp((s) => s.setTransition);
  const dragBegin = useApp((s) => s.dragBegin);
  const dragEnd = useApp((s) => s.dragEnd);

  const info = useMemo(() => {
    if (!project || !clip || clip.kind !== 'video') return null;
    const vt = project.tracks.find((t) => t.kind === 'video');
    if (!vt) return null;
    const idx = vt.clips.findIndex((c) => c.id === clip.id);
    if (idx <= 0) return { hasPrev: false as const };
    const mc = clip as MediaClip;
    return { hasPrev: true as const, transition: mc.transition };
  }, [project, clip]);

  if (!info || clip?.kind !== 'video') {
    return (
      <div className="panel">
        <Hint>Select a video clip (not the first one) to add a transition before it.</Hint>
      </div>
    );
  }

  if (!info.hasPrev) {
    return (
      <div className="panel">
        <Hint>This is the first clip — transitions play <em>between</em> two clips. Add another clip after it.</Hint>
      </div>
    );
  }

  const mc = clip as MediaClip;
  const cur = mc.transition;
  const tap = (fn: () => void) => {
    dragBegin();
    fn();
    dragEnd();
  };

  return (
    <div className="panel">
      <div className="fx-grid">
        {TRANSITIONS.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`fx-card${((cur?.type ?? 'none') === t.key && t.key !== 'none') || (t.key === 'none' && !cur) ? ' active' : ''}`}
            onClick={() => tap(() => setTransition(t.key as TransitionType))}
          >
            <PreviewCanvas
              w={64}
              h={40}
              className="fx-pv"
              draw={(ctx, cw, ch, tt) => transitionPreviewDraw(ctx, cw, ch, tt, t.key)}
            />
            <span className="fx-label">{t.label}</span>
          </button>
        ))}
      </div>
      {cur && (
        <Slider
          label="Duration"
          value={cur.duration}
          min={0.2}
          max={2}
          step={0.05}
          onChange={(v) => setTransition(cur.type, v)}
          onBegin={dragBegin}
          onEnd={() => dragEnd(mc.id)}
          format={(v) => `${v.toFixed(2)}s`}
        />
      )}
      <Hint>Transitions overlap the end of the previous clip with the start of this one.</Hint>
    </div>
  );
}

// ================= CANVAS =================

export function CanvasPanel() {
  const project = useApp((s) => s.project);
  const setRatio = useApp((s) => s.setRatio);
  const setBg = useApp((s) => s.setBg);
  const guides = useApp((s) => s.guides);
  const setGuides = useApp((s) => s.setGuides);
  if (!project) return null;

  return (
    <div className="panel">
      <span className="field-label">Aspect ratio</span>
      <div className="ratio-grid">
        {(['9:16', '16:9', '1:1', '4:5', '4:3', 'orig'] as const).map((k) => {
          const dims = resolveRatio(k, project.origW || 1920, project.origH || 1080);
          const ar = dims.w / dims.h;
          return (
            <button
              key={k}
              type="button"
              className={`ratio-card${project.ratio === k ? ' active' : ''}`}
              onClick={() => setRatio(k)}
            >
              <span
                className="ratio-box"
                style={{
                  width: ar >= 1 ? 34 : 34 * ar,
                  height: ar >= 1 ? 34 / ar : 34,
                }}
              />
              <span>{k === 'orig' ? 'Original' : k}</span>
            </button>
          );
        })}
      </div>

      <span className="field-label">Background (when clip doesn't fill the frame)</span>
      <Segmented
        options={[
          { key: 'fill', label: 'Fill' },
          { key: 'blur', label: 'Blur' },
          { key: 'color', label: 'Color' },
        ]}
        value={project.bg.type}
        onChange={(v) => setBg(v)}
      />
      {project.bg.type === 'color' && (
        <ColorRow colors={BG_COLORS} value={project.bg.color} onSelect={(c) => setBg('color', c)} allowCustom />
      )}

      <span className="field-label">Composition guides (preview only)</span>
      <Segmented
        options={[
          { key: 'none', label: 'Off' },
          { key: 'thirds', label: 'Thirds' },
          { key: 'safe', label: 'Safe area' },
        ]}
        value={guides}
        onChange={(v) => setGuides(v as 'none' | 'thirds' | 'safe')}
      />
      <Hint>Guides help you frame shots — they never appear in the export.</Hint>
    </div>
  );
}

// ================= EFFECTS =================

export function EffectsPanel() {
  const project = useApp((s) => s.project);
  const setEffect = useApp((s) => s.setEffect);
  const resetGlobalEffects = useApp((s) => s.resetGlobalEffects);
  const dragBegin = useApp((s) => s.dragBegin);
  const dragEnd = useApp((s) => s.dragEnd);
  if (!project) return null;
  const fx = project.effects;

  const applyLook = (look: { vignette: number; grain: number; shake: number; glow: number }) => {
    setEffect('vignette', look.vignette);
    setEffect('grain', look.grain);
    setEffect('shake', look.shake);
    setEffect('glow', look.glow);
  };

  return (
    <div className="panel">
      <span className="field-label">Looks</span>
      <div className="chip-grid">
        {(
          [
            { key: 'clean', label: 'Clean', look: { vignette: 0, grain: 0, shake: 0, glow: 0 } },
            { key: 'moody', label: 'Moody', look: { vignette: 0.5, grain: 0.35, shake: 0, glow: 0 } },
            { key: 'dreamy', label: 'Dreamy', look: { vignette: 0.25, grain: 0.15, shake: 0, glow: 0.5 } },
            { key: 'action', label: 'Action', look: { vignette: 0.3, grain: 0.2, shake: 0.25, glow: 0.2 } },
          ] as const
        ).map((o) => (
          <button key={o.key} type="button" className="chip" onClick={() => applyLook(o.look)}>
            {o.label}
          </button>
        ))}
      </div>
      <Hint>Global effects applied to the whole video.</Hint>
      <Slider
        label="Vignette"
        value={fx.vignette}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) => setEffect('vignette', v)}
        onBegin={dragBegin}
        onEnd={dragEnd}
        format={(v) => `${Math.round(v * 100)}%`}
      />
      <Slider
        label="Film grain"
        value={fx.grain}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) => setEffect('grain', v)}
        onBegin={dragBegin}
        onEnd={dragEnd}
        format={(v) => `${Math.round(v * 100)}%`}
      />
      <Slider
        label="Camera shake"
        value={fx.shake}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) => setEffect('shake', v)}
        onBegin={dragBegin}
        onEnd={dragEnd}
        format={(v) => `${Math.round(v * 100)}%`}
      />
      <Slider
        label="Glow"
        value={fx.glow}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) => setEffect('glow', v)}
        onBegin={dragBegin}
        onEnd={dragEnd}
        format={(v) => `${Math.round(v * 100)}%`}
      />
      <div className="panel-actions">
        <ActionBtn icon="reset" label="Reset all global effects" onClick={resetGlobalEffects} />
      </div>
    </div>
  );
}

export type { AudioClip };