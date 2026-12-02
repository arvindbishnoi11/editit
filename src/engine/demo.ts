/* Demo project media generator — everything is created locally with open web
 * APIs (Canvas + MediaRecorder + WebAudio), no downloads, no assets:
 *   - an animated synthwave "video" recorded from a canvas stream
 *   - a synthesized music loop rendered with OfflineAudioContext → WAV
 *   - a generated art still (photo clip)
 */
import { pickRecorderFormat } from '../lib/constants';

export interface DemoMedia {
  video: File;
  music: File;
  still: File;
}

// ---------- shared artwork ----------

function drawDemoFrame(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
  // sky
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.72);
  const hueDrift = Math.sin(t * 0.25) * 12;
  sky.addColorStop(0, `hsl(${262 + hueDrift} 65% 12%)`);
  sky.addColorStop(0.55, `hsl(${292 + hueDrift} 60% 26%)`);
  sky.addColorStop(1, `hsl(${330 + hueDrift} 75% 42%)`);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // stars
  for (let i = 0; i < 40; i++) {
    const x = ((i * 97.3) % 1) * w;
    const y = ((i * 57.7) % 1) * h * 0.4;
    const tw = 0.4 + 0.6 * Math.abs(Math.sin(t * 2 + i));
    ctx.fillStyle = `rgba(255,255,255,${(0.5 * tw).toFixed(2)})`;
    ctx.fillRect(x, y, 1.6, 1.6);
  }

  // sun with stripes
  const sunX = w * 0.5;
  const sunY = h * 0.52 + Math.sin(t * 0.4) * h * 0.015;
  const sunR = Math.min(w, h) * 0.21;
  const sg = ctx.createLinearGradient(0, sunY - sunR, 0, sunY + sunR);
  sg.addColorStop(0, '#ffd166');
  sg.addColorStop(0.55, '#ff9f1c');
  sg.addColorStop(1, '#ff5470');
  ctx.save();
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = sg;
  ctx.fillRect(sunX - sunR, sunY - sunR, sunR * 2, sunR * 2);
  // stripe cutouts (retro sun)
  ctx.fillStyle = `hsl(${292 + hueDrift} 60% 26%)`;
  for (let i = 0; i < 6; i++) {
    const y = sunY + sunR * 0.1 + i * sunR * 0.16 + ((t * 8) % (sunR * 0.16));
    ctx.fillRect(sunX - sunR, y, sunR * 2, sunR * 0.045 + i * 0.7);
  }
  ctx.restore();

  // mountains (two parallax layers)
  const horizon = h * 0.66;
  const layers: { speed: number; amp: number; color: string; base: number }[] = [
    { speed: 14, amp: h * 0.07, color: '#1b1035', base: horizon - h * 0.02 },
    { speed: 30, amp: h * 0.1, color: '#120b26', base: horizon + h * 0.01 },
  ];
  for (const L of layers) {
    ctx.fillStyle = L.color;
    ctx.beginPath();
    ctx.moveTo(0, h);
    const seg = w / 7;
    for (let i = 0; i <= 8; i++) {
      const x = i * seg - ((t * L.speed) % seg);
      const peak = L.base - (0.4 + 0.6 * Math.abs(Math.sin(i * 2.7 + L.speed))) * L.amp;
      ctx.lineTo(x, peak);
      ctx.lineTo(x + seg / 2, L.base);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
  }

  // perspective grid floor (scrolls toward viewer)
  ctx.fillStyle = '#0a0618';
  ctx.fillRect(0, horizon, w, h - horizon);
  ctx.strokeStyle = 'rgba(25,229,160,0.55)';
  ctx.lineWidth = Math.max(1, w * 0.004);
  const vpX = w / 2;
  for (let i = -8; i <= 8; i++) {
    ctx.beginPath();
    ctx.moveTo(vpX + i * w * 0.09, horizon);
    ctx.lineTo(vpX + i * w * 0.55, h);
    ctx.stroke();
  }
  const scroll = (t * 0.55) % 1;
  for (let i = 0; i < 9; i++) {
    const k = (i + scroll) / 9;
    const y = horizon + (h - horizon) * k * k;
    ctx.globalAlpha = 0.25 + 0.75 * k;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // glow line at horizon
  const hg = ctx.createLinearGradient(0, horizon - 6, 0, horizon + 6);
  hg.addColorStop(0, 'rgba(255,84,112,0)');
  hg.addColorStop(0.5, 'rgba(255,159,28,0.8)');
  hg.addColorStop(1, 'rgba(255,84,112,0)');
  ctx.fillStyle = hg;
  ctx.fillRect(0, horizon - 6, w, 12);
}

// ---------- video (canvas → MediaRecorder) ----------

async function recordDemoVideo(seconds: number): Promise<File> {
  if (typeof MediaRecorder === 'undefined') throw new Error('Recording is not supported in this browser');
  const w = 480;
  const h = 854;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  const stream = c.captureStream(30);
  const fmt = pickRecorderFormat();
  let rec: MediaRecorder;
  try {
    rec = new MediaRecorder(stream, fmt.mime ? { mimeType: fmt.mime, videoBitsPerSecond: 2_500_000 } : undefined);
  } catch {
    rec = new MediaRecorder(stream);
  }
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  const done = new Promise<Blob>((resolve) => {
    rec.onstop = () => resolve(new Blob(chunks, { type: chunks[0]?.type || fmt.mime || 'video/webm' }));
  });
  rec.start(200);
  const t0 = performance.now();
  await new Promise<void>((resolve) => {
    const loop = () => {
      const t = (performance.now() - t0) / 1000;
      drawDemoFrame(ctx, w, h, t);
      if (t >= seconds) {
        resolve();
        return;
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  // let the encoder flush the final frames
  await new Promise((r) => setTimeout(r, 250));
  rec.stop();
  stream.getTracks().forEach((tr) => tr.stop());
  const blob = await done;
  return new File([blob], `demo-scene.${fmt.ext}`, { type: blob.type || 'video/webm' });
}

// ---------- music (OfflineAudioContext → WAV) ----------

const NOTE: Record<string, number> = {
  A2: 110, B2: 123.47, C3: 130.81, D3: 146.83, E3: 164.81, F3: 174.61, G3: 196,
  A3: 220, B3: 246.94, C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392, A4: 440,
};

async function synthDemoMusic(seconds: number): Promise<File> {
  const AC: typeof OfflineAudioContext =
    window.OfflineAudioContext ??
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!AC) throw new Error('WebAudio is not supported in this browser');
  const sr = 44100;
  const ctx = new AC(2, Math.ceil(sr * seconds), sr);
  const master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(ctx.destination);

  const tone = (
    freq: number,
    start: number,
    dur: number,
    gain: number,
    type: OscillatorType,
    detune = 0
  ) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.detune.value = detune;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(gain, start + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, start + dur);
    o.connect(g);
    g.connect(master);
    o.start(start);
    o.stop(start + dur + 0.05);
  };

  // 4-chord synthwave loop: Am — F — C — G (2s each), arpeggio + bass + pad
  const chords: { root: string; tones: string[] }[] = [
    { root: 'A2', tones: ['A3', 'C4', 'E4', 'A4'] },
    { root: 'F3', tones: ['F3', 'A3', 'C4', 'F4'] },
    { root: 'C3', tones: ['C3', 'E3', 'G3', 'C4'] },
    { root: 'G3', tones: ['G3', 'B3', 'D4', 'G4'] },
  ];
  const barLen = seconds / chords.length;
  const beat = barLen / 8;
  chords.forEach((ch, bi) => {
    const t0 = bi * barLen;
    // bass: root on beats 0,2,4,6
    for (let b = 0; b < 4; b++) tone(NOTE[ch.root], t0 + b * beat * 2, beat * 1.8, 0.3, 'sine');
    // pad: two detuned saws on the root+third, slow
    tone(NOTE[ch.tones[0]] / 2, t0, barLen, 0.05, 'sawtooth', -6);
    tone(NOTE[ch.tones[1]] / 2, t0, barLen, 0.05, 'sawtooth', 6);
    // arpeggio: 8th notes cycling through the chord
    for (let i = 0; i < 8; i++) {
      const f = NOTE[ch.tones[i % ch.tones.length]] * (i >= 4 ? 2 : 1);
      tone(f, t0 + i * beat, beat * 0.9, 0.12, 'triangle');
    }
  });

  const buf = await ctx.startRendering();
  const wav = encodeWav(buf);
  return new File([wav], 'demo-music.wav', { type: 'audio/wav' });
}

function encodeWav(buffer: AudioBuffer): Blob {
  const numCh = Math.min(2, buffer.numberOfChannels);
  const sr = buffer.sampleRate;
  const len = buffer.length;
  const bytes = 44 + len * numCh * 2;
  const ab = new ArrayBuffer(bytes);
  const v = new DataView(ab);
  const str = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + len * numCh * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, numCh, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * numCh * 2, true);
  v.setUint16(32, numCh * 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, len * numCh * 2, true);
  const chans: Float32Array[] = [];
  for (let c = 0; c < numCh; c++) chans.push(buffer.getChannelData(c));
  let off = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      const s = Math.max(-1, Math.min(1, chans[c][i]));
      v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      off += 2;
    }
  }
  return new Blob([ab], { type: 'audio/wav' });
}

// ---------- still art ----------

async function makeDemoStill(): Promise<File> {
  const w = 864;
  const h = 1080;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  drawDemoFrame(ctx, w, h, 2.4);
  const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not encode the still image');
  return new File([blob], 'demo-still.png', { type: 'image/png' });
}

// ---------- entry ----------

export async function generateDemoMedia(): Promise<DemoMedia> {
  const [video, music, still] = await Promise.all([recordDemoVideo(5), synthDemoMusic(8), makeDemoStill()]);
  return { video, music, still };
}