/* Node smoke test for pure editing logic (no DOM). Run:
 *   npx esbuild scripts/smoke.ts --bundle --platform=node --format=esm --outfile=/tmp/smoke.mjs && node /tmp/smoke.mjs
 * NOTE: always read clips through the store (immer produces new objects on commit).
 */
import { useApp } from '../src/state/store';
import { engine, emptyProject } from '../src/engine/media';
import { playback } from '../src/engine/playback';
import { clipLen, projectDuration, reflowVideoTrack } from '../src/lib/helpers';
import { computeFxMod, computeMotion, hashId } from '../src/engine/fx';
import type { AudioClip, Clip, MediaClip, TextClip } from '../src/lib/types';

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}`, extra ?? '');
  }
}
function approx(a: number, b: number, eps = 1e-6) {
  return Math.abs(a - b) < eps;
}

const P = () => useApp.getState().project!;
const VT = (): MediaClip[] => P().tracks.find((t) => t.kind === 'video')!.clips as MediaClip[];
const clip = (id: string): Clip | undefined =>
  P().tracks.flatMap((t) => t.clips).find((c) => c.id === id);

// ---- setup project in the store ----
const p = emptyProject('Smoke');
useApp.setState({ project: p, screen: 'editor' });
engine.project = p;

const mkVideo = (id: string, assetId: string, start: number, dur: number, speed = 1): MediaClip => ({
  id,
  kind: 'video',
  assetId,
  start,
  in: 0,
  out: dur,
  speed,
  volume: 1,
  muted: false,
  filter: { preset: 'none', intensity: 0, params: {} },
  transform: { rotate: 0, flipH: false, flipV: false },
});

useApp.setState((s) => {
  const vt = s.project!.tracks.find((t) => t.kind === 'video')!;
  vt.clips.push(mkVideo('a', 'ax', 0, 4));
  vt.clips.push(mkVideo('b', 'bx', 4, 3, 2));
  reflowVideoTrack(s.project!);
});

check('clip a len = 4', approx(clipLen(VT()[0]), 4));
check('clip b len = 1.5 (speed 2x of 3s)', approx(clipLen(VT()[1]), 1.5));
check('clip b starts at 4', approx(VT()[1].start, 4));
check('project duration 5.5', approx(projectDuration(P()), 5.5));

// ---- transition ---- (UI wraps this in dragBegin/dragEnd for history)
useApp.setState({ selectedClipId: 'b' });
useApp.getState().dragBegin();
useApp.getState().setTransition('fade', 0.5);
useApp.getState().dragEnd();
check('transition stored', VT()[1].transition?.type === 'fade', JSON.stringify(VT()[1].transition));
check('transition pulls b to 3.5', approx(VT()[1].start, 3.5), VT()[1].start);
check('duration now 5', approx(projectDuration(P()), 5), projectDuration(P()));

// undo removes transition
useApp.getState().undo();
check('undo clears transition', VT()[1].transition === undefined);
check('undo restores b.start=4', approx(VT()[1].start, 4), VT()[1].start);
useApp.getState().redo();
check('redo re-applies transition', VT()[1].transition?.type === 'fade' && approx(VT()[1].start, 3.5));

// ---- split ---- (undo/redo clear the selection, so re-select)
useApp.setState({ selectedClipId: 'b' });
playback.time = 4.4; // inside b (3.5 .. 5)
useApp.getState().splitSelected();
check('split created second clip', VT().length === 3, VT().length);
const b1 = VT()[1];
const b2 = VT()[2];
if (b1 && b2) {
  check('split b1 out (source) = 1.8', approx(b1.out, 1.8), b1.out);
  check('split b2 in = 1.8', approx(b2.in, 1.8));
  check('split b2 starts at 4.4', approx(b2.start, 4.4));
  check('split keeps total duration 5', approx(projectDuration(P()), 5), projectDuration(P()));
} else {
  failures++;
}

// ---- trim ----
useApp.setState({ selectedClipId: b2.id });
const before = { start: b2.start, in: b2.in, out: b2.out, len: clipLen(b2) };
useApp.getState().trimClip(b2.id, 'end', before, 0.25); // +0.25s timeline at speed 2 => +0.5 source
check('trim end extends out by 0.5', approx(VT()[2].out, before.out + 0.5), VT()[2].out);
const cur2 = VT()[2];
const before2 = { start: cur2.start, in: cur2.in, out: cur2.out, len: clipLen(cur2) };
useApp.getState().trimClip(b2.id, 'start', before2, -0.1); // grow head by .1s
check('trim start grows in-point left by 0.2 source', approx(VT()[2].in, before2.in - 0.2), VT()[2].in);
// in a contiguous video track the start is clamped by the previous clip's end (ripple model)
const prevEnd = VT()[1].start + clipLen(VT()[1]);
check('trim start clamped by previous clip', approx(VT()[2].start, prevEnd), VT()[2].start);
check('trimmed clip got longer', clipLen(VT()[2]) > before2.len + 0.09);

// ---- speed change reflows ----
useApp.setState({ selectedClipId: VT()[0].id });
const aLenBefore = clipLen(VT()[0]);
useApp.getState().setSpeed(2);
check('speed 2 halves a len', approx(clipLen(VT()[0]), aLenBefore / 2));
check('b reflowed after a shrank', approx(VT()[1].start, aLenBefore / 2 - 0.5), VT()[1].start);
useApp.getState().setSpeed(1);

// ---- audio clip ----
useApp.setState((s) => {
  const at = s.project!.tracks.find((t) => t.kind === 'audio')!;
  at.clips.push({ id: 'snd', kind: 'audio', assetId: 'sx', start: 0, in: 0, out: 6, volume: 1, muted: false });
});
check('audio clip len 6', approx(clipLen(clip('snd') as AudioClip), 6));

// ---- text clip ----
playback.time = 1;
useApp.getState().addText();
const textId = useApp.getState().selectedClipId!;
const tc = clip(textId) as TextClip;
check('text clip added', tc.kind === 'text' && tc.text === 'Your text');
check('text starts at playhead', approx(tc.start, 1));
useApp.getState().updateSelectedText({ text: 'Namaste', style: { size: 9 } });
check('text updated live', (clip(textId) as TextClip).text === 'Namaste');
check('text style updated', (clip(textId) as TextClip).style.size === 9);
check('text anim default', (clip(textId) as TextClip).anim === 'rise');

// ---- sticker ----
useApp.getState().addSticker('🔥');
const stkId = useApp.getState().selectedClipId!;
check('sticker added', (clip(stkId) as { emoji: string }).emoji === '🔥');

// ---- delete reflows video ----
useApp.setState({ selectedClipId: VT()[0].id });
const nBefore = VT().length;
useApp.getState().deleteSelected();
check('clip deleted', VT().length === nBefore - 1);
check('first clip starts at 0 after delete', approx(VT()[0].start, 0));

// ---- ratio ----
useApp.getState().setRatio('16:9');
check('ratio set', P().ratio === '16:9');

// ---- effects ----
useApp.getState().setEffect('vignette', 0.5);
check('effect set', P().effects.vignette === 0.5);

// ---- motion / per-clip fx / voice fx ----
const vid = VT()[0];
useApp.setState({ selectedClipId: vid.id });
useApp.getState().setMotion('kenBurns');
check('motion set', (clip(vid.id) as MediaClip).motion === 'kenBurns');
useApp.getState().toggleClipFx('glitch');
let fxOn = (clip(vid.id) as MediaClip).fx;
check('fx toggled on', !!fxOn && fxOn.length === 1 && fxOn[0].key === 'glitch');
useApp.getState().setFxAmount('glitch', 0.3);
check('fx amount set', approx((clip(vid.id) as MediaClip).fx![0].amount, 0.3));
useApp.getState().toggleClipFx('glitch');
check('fx toggled off', (clip(vid.id) as MediaClip).fx === undefined);
useApp.getState().setVoiceFx('echo');
check('voice fx set', (clip(vid.id) as MediaClip).voiceFx === 'echo');
useApp.getState().setVoiceFx('none');
check('voice fx cleared', (clip(vid.id) as MediaClip).voiceFx === undefined);

// ---- new transitions ----
useApp.setState({ selectedClipId: VT()[1].id });
useApp.getState().setTransition('glitch');
check('glitch transition set', VT()[1].transition?.type === 'glitch');
useApp.getState().setTransition('circle');
check('iris transition set', VT()[1].transition?.type === 'circle');

// ---- sticker + text anims ----
useApp.setState({ selectedClipId: stkId });
useApp.getState().updateSelectedSticker({ anim: 'spin' });
check('sticker anim set', (clip(stkId) as { anim?: string }).anim === 'spin');
useApp.setState({ selectedClipId: textId });
useApp.getState().updateSelectedText({ anim: 'glitch' });
check('text anim set', (clip(textId) as TextClip).anim === 'glitch');

// ---- fx engine determinism (pure fn of time => identical frames) ----
const m1 = computeMotion('kenBurns', 0.4, 720, 1280);
const m2 = computeMotion('kenBurns', 0.4, 720, 1280);
check('motion deterministic + non-null', m1 !== null && JSON.stringify(m1) === JSON.stringify(m2));
check('motion none => null', computeMotion('none', 0.4, 720, 1280) === null);
const modA = computeFxMod([{ key: 'zoomPulse', amount: 0.8 }], 1.234, hashId('clipX'));
const modB = computeFxMod([{ key: 'zoomPulse', amount: 0.8 }], 1.234, hashId('clipX'));
check('fx mod deterministic', JSON.stringify(modA) === JSON.stringify(modB));
let flashSeen = 0;
for (let i = 0; i < 200; i++) {
  flashSeen = Math.max(flashSeen, computeFxMod([{ key: 'flash', amount: 1 }], i * 0.01, 7).flash);
}
check('flash fx flashes over time', flashSeen > 0.1, flashSeen);

// ---- advanced customization: opacity / blend / eq ----
useApp.setState({ selectedClipId: VT()[0].id });
useApp.getState().setOpacity(0.5);
check('media opacity set', approx((clip(VT()[0].id) as MediaClip).opacity ?? 0, 0.5));
useApp.getState().setOpacity(1);
check('media opacity cleared at 100%', (clip(VT()[0].id) as MediaClip).opacity === undefined);
useApp.getState().setBlend('screen');
check('blend set', (clip(VT()[0].id) as MediaClip).blend === 'screen');
useApp.getState().setBlend('normal');
check('blend cleared', (clip(VT()[0].id) as MediaClip).blend === undefined);
useApp.getState().setEq({ bass: 0.8, treble: 0.4 });
const eqc = clip(VT()[0].id) as MediaClip;
check('eq set', approx(eqc.bass ?? 0, 0.8) && approx(eqc.treble ?? 0, 0.4));
useApp.getState().setEq({ bass: 0, treble: 0 });
check('eq cleared', (clip(VT()[0].id) as MediaClip).bass === undefined);
useApp.getState().setReframe({ zoom: 1.8, panX: 0.1, panY: -0.2 });
const rf = clip(VT()[0].id) as MediaClip;
check('reframe set', approx(rf.zoom ?? 0, 1.8) && approx(rf.panX ?? 0, 0.1) && approx(rf.panY ?? 0, -0.2));
useApp.getState().setReframe({ zoom: 1, panX: 0, panY: 0 });
check('reframe cleared at neutral', (clip(VT()[0].id) as MediaClip).zoom === undefined);

// ---- custom filters ----
const NEUTRAL = { brightness: 1, contrast: 1, saturate: 1, sepia: 0, grayscale: 0, hue: 0 };
useApp.getState().addCustomFilter('My Look', { ...NEUTRAL, saturate: 1.9, hue: 20 });
const cfs = P().customFilters ?? [];
check('custom filter added', cfs.length === 1 && cfs[0].name === 'My Look');
useApp.getState().applyCustomFilter(cfs[0].id);
const fc = (clip(VT()[0].id) as MediaClip).filter;
check('custom filter applied', fc?.preset === 'custom' && fc.params.saturate === 1.9);
useApp.getState().deleteCustomFilter(cfs[0].id);
check('custom filter deleted', (P().customFilters ?? []).length === 0);
check('clips using custom filter reset', (clip(VT()[0].id) as MediaClip).filter?.preset === 'none');

// ---- text advanced style ----
useApp.setState({ selectedClipId: textId });
useApp.getState().updateSelectedText({ style: { opacity: 0.6, rotation: 12, letterSpacing: 0.4, lineHeight: 1.6 } });
const ts = (clip(textId) as TextClip).style;
check('text opacity set', approx(ts.opacity ?? 0, 0.6));
check('text rotation set', ts.rotation === 12);
check('text spacing + line height set', approx(ts.letterSpacing ?? 0, 0.4) && approx(ts.lineHeight ?? 0, 1.6));

// ---- sticker opacity ----
useApp.setState({ selectedClipId: stkId });
useApp.getState().updateSelectedSticker({ opacity: 0.5 });
check('sticker opacity set', approx((clip(stkId) as { opacity?: number }).opacity ?? 0, 0.5));

// ---- duplicate / split-all / apply-to-all / track flags / guides ----
const vtCountBefore = VT().length;
useApp.setState({ selectedClipId: VT()[0].id });
useApp.getState().duplicateSelected();
check('duplicate adds a clip', VT().length === vtCountBefore + 1);
const dupSel = useApp.getState().selectedClipId;
check('duplicate selected + video track contiguous', !!dupSel && VT().some((c) => c.id === dupSel) && approx(VT()[0].start, 0));

playback.time = VT()[0].start + clipLen(VT()[0]) / 2;
const beforeSplit = P().tracks.reduce((n, t) => n + t.clips.length, 0);
useApp.getState().splitAllAtPlayhead();
const afterSplit = P().tracks.reduce((n, t) => n + t.clips.length, 0);
check('split all added clips', afterSplit > beforeSplit);

useApp.setState({ selectedClipId: VT()[0].id });
useApp.getState().setFilterPreset('noir');
useApp.getState().applyFilterToAll();
check('filter applied to all clips', VT().every((c) => c.filter?.preset === 'noir'));

useApp.setState({ selectedClipId: VT()[1].id });
useApp.getState().setSpeed(2);
useApp.getState().applySpeedToAll();
check('speed applied to all clips', VT().every((c) => c.speed === 2));
useApp.setState({ selectedClipId: VT()[1].id });
useApp.getState().setSpeed(1);
useApp.getState().applySpeedToAll();
check('speed reset to 1 for all', VT().every((c) => c.speed === 1));

useApp.setState({ selectedClipId: VT()[0].id });
useApp.getState().setMotion('zoomIn');
useApp.getState().toggleClipFx('snow');
useApp.getState().applyMotionFxToAll();
check('motion applied to all clips', VT().every((c) => c.motion === 'zoomIn'));
check('fx applied to all clips', VT().every((c) => (c.fx?.length ?? 0) === 1 && c.fx![0].key === 'snow'));

useApp.getState().setOpacity(0.4);
useApp.getState().resetClipCustom();
check('reset custom clears opacity', (clip(VT()[0].id) as MediaClip).opacity === undefined);

const vidTrack = P().tracks.find((t) => t.kind === 'video')!;
useApp.getState().toggleTrackMute(vidTrack.id);
check('track muted', P().tracks.find((t) => t.id === vidTrack.id)?.muted === true);
useApp.getState().toggleTrackLock(vidTrack.id);
check('track locked', P().tracks.find((t) => t.id === vidTrack.id)?.locked === true);
useApp.getState().toggleTrackMute(vidTrack.id);
useApp.getState().toggleTrackLock(vidTrack.id);

useApp.getState().setEffect('grain', 0.7);
useApp.getState().resetGlobalEffects();
check('global effects reset', P().effects.grain === 0 && P().effects.vignette === 0);

useApp.getState().setGuides('thirds');
check('guides set', useApp.getState().guides === 'thirds');
useApp.getState().setGuides('none');

console.log(failures === 0 ? '\nALL SMOKE TESTS PASSED' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);