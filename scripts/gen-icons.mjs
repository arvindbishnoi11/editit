/* Generates PNG app icons with zero dependencies (pure zlib + PNG chunks).
 * - public/ PWA icons
 * - android launcher icons + adaptive foreground (Capacitor), if android/ exists
 */
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---------- tiny PNG encoder ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePNG(width, height, pixelAt) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  let o = 0;
  for (let y = 0; y < height; y++) {
    raw[o++] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixelAt(x, y);
      raw[o++] = r;
      raw[o++] = g;
      raw[o++] = b;
      raw[o++] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- drawing helpers ----------
function lerp(a, b, t) {
  return a + (b - a) * t;
}

const C1 = [0x19, 0xe5, 0xa0]; // mint
const C2 = [0x0f, 0xa2, 0xff]; // azure

function roundRectSDF(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  const ax = Math.max(dx, 0);
  const ay = Math.max(dy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(dx, dy), 0) - r;
}

function circleSDF(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}

function polySDF(px, py, pts, r) {
  let d = -1e9;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    const ex = x2 - x1;
    const ey = y2 - y1;
    const nx = ey;
    const ny = -ex;
    const len = Math.hypot(nx, ny);
    const dist = ((px - x1) * nx + (py - y1) * ny) / len;
    d = Math.max(d, dist);
  }
  return d - r;
}

function smoothstep(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function gradColor(px, py, s) {
  const g = (px / s) * 0.62 + (py / s) * 0.38;
  return [lerp(C1[0], C2[0], g), lerp(C1[1], C2[1], g), lerp(C1[2], C2[2], g)];
}

function trianglePts(cx, cy, R) {
  return [
    [cx - R * 0.62, cy - R * 0.86],
    [cx - R * 0.62, cy + R * 0.86],
    [cx + R * 0.95, cy],
  ];
}

/** PWA / legacy launcher icon: gradient rounded square (or circle) + dark play mark */
function makeIcon(size, { maskable = false, round = false } = {}) {
  const s = size;
  const bgPad = maskable || round ? 0 : 0.055;
  const bgR = round ? s : s * 0.219;
  const triScale = maskable ? 0.62 : 0.72;
  const cx = s * (maskable || round ? 0.52 : 0.545);
  const cy = s * 0.5;
  const R = s * 0.3 * triScale * (0.72 / 0.72);

  return encodePNG(s, s, (x, y) => {
    const px = x + 0.5;
    const py = y + 0.5;

    const bgD = round
      ? circleSDF(px, py, s / 2, s / 2, s / 2 - 0.5)
      : roundRectSDF(px, py, s / 2, s / 2, s / 2 - bgPad * s, s / 2 - bgPad * s, bgR);
    if (bgD > 0.5) return [0, 0, 0, 0];
    const bgA = 1 - smoothstep(-0.5, 0.5, bgD);
    let [r, g, b] = gradColor(px, py, s);

    const sheen = Math.max(0, 1 - Math.hypot(px - s * 0.2, py - s * 0.15) / (s * 0.75));
    r = Math.min(255, r + sheen * 26);
    g = Math.min(255, g + sheen * 26);
    b = Math.min(255, b + sheen * 26);

    let dark = 0;
    for (const dy of [-0.13, 0, 0.13]) {
      const d = Math.hypot(px - s * 0.235, py - s * (0.5 + dy));
      dark = Math.max(dark, 1 - smoothstep(s * 0.026, s * 0.036, d));
    }

    const triD = polySDF(px, py, trianglePts(cx, cy, R), s * 0.028);
    const triA = 1 - smoothstep(-0.5, 0.5, triD);

    const markA = Math.max(dark * 0.9, triA);
    r = Math.round(lerp(r, 0x0b, markA));
    g = Math.round(lerp(g, 0x0d, markA));
    b = Math.round(lerp(b, 0x12, markA));

    return [r, g, b, Math.round(255 * bgA)];
  });
}

/** Adaptive-icon foreground: transparent bg + dark mark inside the 66% safe zone */
function makeForeground(size) {
  const s = size;
  const triR = s * 0.185; // ~ safe zone
  const cx = s * 0.52;
  const cy = s * 0.5;
  return encodePNG(s, s, (x, y) => {
    const px = x + 0.5;
    const py = y + 0.5;
    let dark = 0;
    for (const dy of [-0.075, 0, 0.075]) {
      const d = Math.hypot(px - s * 0.315, py - s * (0.5 + dy));
      dark = Math.max(dark, 1 - smoothstep(s * 0.016, s * 0.023, d));
    }
    const triD = polySDF(px, py, trianglePts(cx, cy, triR), s * 0.018);
    const triA = 1 - smoothstep(-0.5, 0.5, triD);
    const markA = Math.max(dark * 0.92, triA);
    if (markA <= 0.004) return [0, 0, 0, 0];
    return [
      Math.round(lerp(0x0b, 0x0b, 1)),
      Math.round(0x0d),
      Math.round(0x12),
      Math.round(255 * markA),
    ];
  });
}

// ---------- write PWA icons ----------
mkdirSync(join(root, 'public'), { recursive: true });
writeFileSync(join(root, 'public', 'icon-192.png'), makeIcon(192));
writeFileSync(join(root, 'public', 'icon-512.png'), makeIcon(512));
writeFileSync(join(root, 'public', 'icon-512-maskable.png'), makeIcon(512, { maskable: true }));
console.log('PWA icons written to public/');

// ---------- write Android icons (only if the platform exists) ----------
const RES = join(root, 'android', 'app', 'src', 'main', 'res');
if (existsSync(RES)) {
  const densities = [
    ['mdpi', 48, 108],
    ['hdpi', 72, 162],
    ['xhdpi', 96, 216],
    ['xxhdpi', 144, 324],
    ['xxxhdpi', 192, 432],
  ];
  for (const [name, legacy, fg] of densities) {
    const dir = join(RES, `mipmap-${name}`);
    if (!existsSync(dir)) continue;
    writeFileSync(join(dir, 'ic_launcher.png'), makeIcon(legacy));
    writeFileSync(join(dir, 'ic_launcher_round.png'), makeIcon(legacy, { round: true }));
    writeFileSync(join(dir, 'ic_launcher_foreground.png'), makeForeground(fg));
  }
  // gradient background for adaptive icons
  writeFileSync(
    join(RES, 'drawable', 'ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <gradient
        android:startColor="#19E5A0"
        android:endColor="#0FA2FF"
        android:angle="315"
        android:type="linear" />
</shape>
`
  );
  for (const f of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
    writeFileSync(
      join(RES, 'mipmap-anydpi-v26', f),
      `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
`
    );
  }
  console.log('Android icons written to android/app/src/main/res/');
} else {
  console.log('android/ not found — run `npm run android:add` then `npm run icons` again for Android icons.');
}