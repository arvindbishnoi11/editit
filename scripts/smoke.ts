/* Node smoke test for pure editing logic (no DOM). Run:
 *   npx esbuild scripts/smoke.ts --bundle --platform=node --format=esm --outfile=/tmp/smoke.mjs && node /tmp/smoke.mjs
 * NOTE: always read clips through the store (immer produces new objects on commit).
 */
import { useApp } from '../src/state/store';
import { engine, emptyProject } from '../src/engine/media';
import { playback } from '../src/engine/playback';
import { clipLen, projectDuration, reflowVideoTrack } from '../src/lib/helpers';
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

console.log(failures === 0 ? '\nALL SMOKE TESTS PASSED' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);