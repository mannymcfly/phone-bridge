// Generates the Phone Bridge icon: a near-black rounded square with two clean
// white arrows (⇄). Renders any size as PNG, plus a multi-size .ico. No image library.
const fs = require('fs');
const zlib = require('zlib');

// ---------- PNG / ICO encoding ----------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(S, rgba) {
  const raw = Buffer.alloc((S * 4 + 1) * S);
  for (let y = 0; y < S; y++) rgba.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(S, 0);
  ihdr.writeUInt32BE(S, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- design (authored on a 180 x 180 grid) ----------
const GRID = 180;
const MARGIN = 6;            // space around the rounded square
const RADIUS = 40;           // corner radius
const STROKE = 13;           // arrow line width (round caps)
const BG = [25, 25, 25];     // #191919
const INK = [255, 255, 255];

// Each stroke is a straight segment; distance-to-segment gives round caps for free.
const STROKES = [
  // top arrow, pointing right
  [[50, 70], [130, 70]], [[130, 70], [112, 52]], [[130, 70], [112, 88]],
  // bottom arrow, pointing left
  [[130, 110], [50, 110]], [[50, 110], [68, 92]], [[50, 110], [68, 128]],
];

function distToSeg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

// Signed distance to the rounded square (negative inside).
function roundedSquareSdf(px, py) {
  const half = (GRID - 2 * MARGIN) / 2, c = GRID / 2;
  const qx = Math.abs(px - c) - (half - RADIUS);
  const qy = Math.abs(py - c) - (half - RADIUS);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - RADIUS;
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));

function renderIcon(S = 180) {
  const k = GRID / S;                          // grid units per pixel
  const stroke = Math.max(STROKE, 1.4 * k);    // keep arrows visible at 16px
  const SS = S <= 32 ? 4 : 2;                  // supersampling for smooth edges
  const rgba = Buffer.alloc(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let alpha = 0, ink = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = (x + (sx + 0.5) / SS) * k, py = (y + (sy + 0.5) / SS) * k;
          if (roundedSquareSdf(px, py) > 0) continue;
          alpha++;
          let d = Infinity;
          for (const [a, b] of STROKES) d = Math.min(d, distToSeg(px, py, a, b));
          if (d <= stroke / 2) ink++;
        }
      }
      const o = (y * S + x) * 4;
      const t = alpha ? ink / alpha : 0;
      for (let c = 0; c < 3; c++) rgba[o + c] = Math.round(BG[c] + (INK[c] - BG[c]) * t);
      rgba[o + 3] = Math.round(255 * clamp01(alpha / (SS * SS)));
    }
  }
  return encodePng(S, rgba);
}

// Windows .ico holding PNG images at several sizes (supported since Vista).
function renderIco(sizes = [16, 24, 32, 48, 64, 128, 256]) {
  const pngs = sizes.map((s) => renderIcon(s));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = 6 + 16 * sizes.length;
  const entries = sizes.map((s, i) => {
    const e = Buffer.alloc(16);
    e[0] = s >= 256 ? 0 : s;
    e[1] = s >= 256 ? 0 : s;
    e.writeUInt16LE(1, 4);   // planes
    e.writeUInt16LE(32, 6);  // bits per pixel
    e.writeUInt32LE(pngs[i].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += pngs[i].length;
    return e;
  });
  return Buffer.concat([header, ...entries, ...pngs]);
}

function ensureIcon(file) {
  if (fs.existsSync(file)) return;
  fs.writeFileSync(file, renderIcon());
}

module.exports = { ensureIcon, renderIcon, renderIco };
