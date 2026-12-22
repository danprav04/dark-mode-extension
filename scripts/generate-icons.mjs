/**
 * Zero-dependency PNG icon generator for AutoDark.
 * Renders crisp supersampled RGBA icons (squircle + crescent moon + star).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..', 'icons');

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * stride, y * stride + stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, min = 0, max = 1) {
  return Math.min(max, Math.max(min, v));
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Signed distance to a rounded box centered at origin. */
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r;
}

/** Signed distance to a 4-point sparkle star. */
function sdSparkle(px, py, r) {
  const ax = Math.abs(px);
  const ay = Math.abs(py);
  // Concave diamond via superellipse-like distance
  const d = Math.pow(ax, 0.55) + Math.pow(ay, 0.55) - Math.pow(r, 0.55);
  return d * r * 1.15;
}

function blendOver(dst, sr, sg, sb, sa) {
  const a = clamp(sa);
  const outA = a + dst[3] * (1 - a);
  if (outA <= 0) return;
  dst[0] = (sr * a + dst[0] * dst[3] * (1 - a)) / outA;
  dst[1] = (sg * a + dst[1] * dst[3] * (1 - a)) / outA;
  dst[2] = (sb * a + dst[2] * dst[3] * (1 - a)) / outA;
  dst[3] = outA;
}

function renderIcon(size, variant) {
  const isOff = variant === 'off';
  const rgba = Buffer.alloc(size * size * 4);
  const samples = size <= 32 ? 4 : 3;
  const invSamples = 1 / (samples * samples);
  const pxScale = 1 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = (x + (sx + 0.5) / samples) / size - 0.5;
          const v = (y + (sy + 0.5) / samples) / size - 0.5;
          const col = [0, 0, 0, 0];

          // Outer obsidian squircle
          const boxDist = sdRoundedBox(u, v, 0.44, 0.44, 0.14);
          const boxAlpha = 1 - smoothstep(-pxScale * 0.6, pxScale * 0.6, boxDist);

          if (boxAlpha > 0) {
            const gradT = clamp((v + 0.45) / 0.9);
            let bgR = mix(isOff ? 27 : 22, isOff ? 18 : 11, gradT);
            let bgG = mix(isOff ? 28 : 24, isOff ? 19 : 13, gradT);
            let bgB = mix(isOff ? 31 : 38, isOff ? 22 : 20, gradT);

            // Subtle inner glow behind crescent when active
            if (!isOff) {
              const glowDist = Math.hypot(u + 0.03, v + 0.01);
              const glow = Math.exp(-glowDist * glowDist * 10.5) * 0.34;
              bgR = mix(bgR, 94, glow);
              bgG = mix(bgG, 106, glow);
              bgB = mix(bgB, 210, glow);
            }

            // Specular rim stroke along squircle edge
            const rimBand = 1 - smoothstep(0.0, pxScale * 1.45, Math.abs(boxDist + pxScale * 0.7));
            const topSpec = clamp(0.65 - v * 1.5, 0.15, 1.0);
            const rimStrength = rimBand * (isOff ? 0.22 : 0.36) * topSpec;
            const rimR = isOff ? 130 : 148;
            const rimG = isOff ? 132 : 160;
            const rimB = isOff ? 142 : 245;
            bgR = mix(bgR, rimR, rimStrength);
            bgG = mix(bgG, rimG, rimStrength);
            bgB = mix(bgB, rimB, rimStrength);

            blendOver(col, bgR / 255, bgG / 255, bgB / 255, boxAlpha);

            // Crescent moon: outer circle minus offset inner circle
            const outerMoon = Math.hypot(u + 0.03, v + 0.0) - 0.265;
            const innerCut = Math.hypot(u - 0.095, v + 0.085) - 0.215;
            const moonDist = Math.max(outerMoon, -innerCut);
            const moonAlpha = 1 - smoothstep(-pxScale * 0.65, pxScale * 0.65, moonDist);

            if (moonAlpha > 0) {
              const mT = clamp((u + v + 0.38) / 0.72);
              const mR = isOff ? mix(132, 92, mT) : mix(244, 152, mT);
              const mG = isOff ? mix(134, 94, mT) : mix(246, 166, mT);
              const mB = isOff ? mix(142, 102, mT) : mix(255, 252, mT);
              blendOver(col, mR / 255, mG / 255, mB / 255, moonAlpha * (isOff ? 0.85 : 1));
            }

            // Crisp sparkle star in upper-right when active
            if (!isOff) {
              const starDist = sdSparkle(u - 0.195, v + 0.185, 0.072);
              const starAlpha = 1 - smoothstep(-pxScale * 0.45, pxScale * 0.55, starDist);
              if (starAlpha > 0) {
                blendOver(col, 232 / 255, 236 / 255, 255 / 255, starAlpha * 0.95);
              }
            } else {
              // Subtle diagonal slash across bottom-right when off
              const ax = u - 0.0;
              const ay = v - 0.0;
              const proj = clamp((ax * 0.7071 + ay * 0.7071 + 0.24) / 0.48, 0, 1);
              const lx = -0.17 + proj * 0.34;
              const ly = -0.17 + proj * 0.34;
              const lineDist = Math.hypot(u - lx, v - ly) - 0.028;
              const lineAlpha = 1 - smoothstep(-pxScale * 0.5, pxScale * 0.5, lineDist);
              if (lineAlpha > 0) {
                blendOver(col, 22 / 255, 23 / 255, 26 / 255, lineAlpha * 0.85);
              }
              const coreDist = Math.hypot(u - lx, v - ly) - 0.015;
              const coreAlpha = 1 - smoothstep(-pxScale * 0.5, pxScale * 0.5, coreDist);
              if (coreAlpha > 0) {
                blendOver(col, 161 / 255, 161 / 255, 170 / 255, coreAlpha * 0.92);
              }
            }
          }

          accR += col[0] * col[3];
          accG += col[1] * col[3];
          accB += col[2] * col[3];
          accA += col[3];
        }
      }

      const idx = (y * size + x) * 4;
      const a = accA * invSamples;
      if (a > 0) {
        rgba[idx] = Math.round(clamp(accR / accA) * 255);
        rgba[idx + 1] = Math.round(clamp(accG / accA) * 255);
        rgba[idx + 2] = Math.round(clamp(accB / accA) * 255);
        rgba[idx + 3] = Math.round(clamp(a) * 255);
      }
    }
  }

  return encodePng(size, size, rgba);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(OUT_DIR, `icon-${size}.png`), renderIcon(size, 'active'));
  fs.writeFileSync(path.join(OUT_DIR, `icon-off-${size}.png`), renderIcon(size, 'off'));
}
console.log(`Generated 8 icons in ${OUT_DIR}`);
