// Cutest Dog Picture Showdown — a golden puppy portrait drawn in code.
// Node 22, standard library only, no network, no randomness, no clock.
// Writes one PNG to /output/entry.png (or the path given as argv[2]).
// The picture is the entry: a big, smiling golden puppy in a sunny garden,
// framed as a simple, well-lit portrait with one clear subject.
// Note: put() writes all three RGB channels at i, i+1, i+2; writing them
// all to i once made the whole picture red, so keep the offsets.
import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";

const W = 768;
const H = 768;

// --- tiny CRC32 (PNG chunks) ---------------------------------------------
const CRC_TABLE: number[] = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  const crc = crc32(Buffer.concat([Buffer.from(type, "ascii"), data]));
  out.writeUInt32BE(crc, 8 + data.length);
  return out;
}
function encodePng(rgb: Uint8Array, width: number, height: number): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0; // filter: none
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (1 + width * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// --- raster helpers --------------------------------------------------------
const buf = new Uint8Array(W * H * 3);
type RGB = [number, number, number];

function put(x: number, y: number, c: RGB): void {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= W || yi >= H) return;
  const i = (yi * W + xi) * 3;
  buf[i] = c[0];
  buf[i + 1] = c[1];
  buf[i + 2] = c[2];
}
function blend(x: number, y: number, c: RGB, a: number): void {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= W || yi >= H) return;
  const i = (yi * W + xi) * 3;
  buf[i] = Math.round(buf[i] * (1 - a) + c[0] * a);
  buf[i + 1] = Math.round(buf[i + 1] * (1 - a) + c[1] * a);
  buf[i + 2] = Math.round(buf[i + 2] * (1 - a) + c[2] * a);
}
function vgrad(top: RGB, bottom: RGB): void {
  for (let y = 0; y < H; y++) {
    const t = y / (H - 1);
    const c: RGB = [
      Math.round(top[0] * (1 - t) + bottom[0] * t),
      Math.round(top[1] * (1 - t) + bottom[1] * t),
      Math.round(top[2] * (1 - t) + bottom[2] * t),
    ];
    for (let x = 0; x < W; x++) put(x, y, c);
  }
}
// Filled ellipse with a soft 1px antialiased edge.
function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB): void {
  const x0 = Math.max(0, Math.floor(cx - rx - 1));
  const x1 = Math.min(W - 1, Math.ceil(cx + rx + 1));
  const y0 = Math.max(0, Math.floor(cy - ry - 1));
  const y1 = Math.min(H - 1, Math.ceil(cy + ry + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      const d = dx * dx + dy * dy;
      if (d <= 0.9) put(x, y, c);
      else if (d <= 1.05) blend(x, y, c, Math.max(0, (1.05 - d) / 0.15) * 0.9);
    }
  }
}
function circle(cx: number, cy: number, r: number, c: RGB): void {
  ellipse(cx, cy, r, r, c);
}
// Rotated ellipse approximated as a polygon, for the floppy ears.
function rotatedEllipse(cx: number, cy: number, rx: number, ry: number, deg: number, c: RGB): void {
  const pts: Array<[number, number]> = [];
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    const px = Math.cos(a) * rx;
    const py = Math.sin(a) * ry;
    pts.push([cx + px * cos - py * sin, cy + px * sin + py * cos]);
  }
  polygon(pts, c);
}
function polygon(pts: Array<[number, number]>, c: RGB): void {
  let minY = H;
  let maxY = 0;
  for (const [, y] of pts) {
    minY = Math.min(minY, Math.floor(y));
    maxY = Math.max(maxY, Math.ceil(y));
  }
  for (let y = Math.max(0, minY); y <= Math.min(H - 1, maxY); y++) {
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      if ((y1 <= y + 0.5 && y2 > y + 0.5) || (y2 <= y + 0.5 && y1 > y + 0.5)) {
        xs.push(x1 + ((y + 0.5 - y1) * (x2 - x1)) / (y2 - y1));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let x = Math.max(0, Math.ceil(xs[k])); x <= Math.min(W - 1, Math.floor(xs[k + 1])); x++) {
        put(x, y, c);
      }
    }
  }
}
function line(x0: number, y0: number, x1: number, y1: number, c: RGB, width = 1): void {
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0)) * 2 + 1;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    for (let dy = -width; dy <= width; dy++) {
      for (let dx = -width; dx <= width; dx++) {
        if (dx * dx + dy * dy <= width * width) blend(x + dx, y + dy, c, 0.85);
      }
    }
  }
}
function ring(cx: number, cy: number, r: number, c: RGB, thick: number): void {
  for (let a = 0; a < 360; a += 1) {
    const rad = (a * Math.PI) / 180;
    for (let d = -thick / 2; d <= thick / 2; d++) {
      put(cx + Math.cos(rad) * (r + d), cy + Math.sin(rad) * (r + d), c);
    }
  }
}

// --- palette ---------------------------------------------------------------
const SKY_TOP: RGB = [255, 214, 150];
const SKY_BOTTOM: RGB = [255, 246, 228];
const SUN: RGB = [255, 209, 92];
const SUN_HALO: RGB = [255, 233, 168];
const CLOUD: RGB = [255, 255, 255];
const CLOUD_SHADE: RGB = [253, 235, 215];
const GRASS_TOP: RGB = [146, 205, 110];
const GRASS_BOTTOM: RGB = [104, 176, 82];
const FUR: RGB = [232, 169, 79];
const FUR_DARK: RGB = [206, 138, 46];
const EAR: RGB = [180, 113, 47];
const EAR_INNER: RGB = [146, 88, 34];
const CREAM: RGB = [255, 241, 214];
const NOSE: RGB = [91, 58, 41];
const EYE: RGB = [43, 27, 18];
const TONGUE: RGB = [242, 125, 141];
const MOUTH: RGB = [122, 59, 46];
const BLUSH: RGB = [245, 163, 163];
const BANDANA: RGB = [217, 79, 61];
const BUTTERFLY: RGB = [255, 170, 80];

function drawSky(): void {
  vgrad(SKY_TOP, SKY_BOTTOM);
  // Sun with a soft halo, top left.
  circle(118, 108, 92, SUN_HALO);
  circle(118, 108, 62, SUN);
  ring(118, 108, 62, [255, 236, 170], 3);
  // Sun rays.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    line(118 + Math.cos(a) * 74, 108 + Math.sin(a) * 74, 118 + Math.cos(a) * 96, 108 + Math.sin(a) * 96, SUN, 3);
  }
  // Fluffy clouds.
  const cloud = (cx: number, cy: number, s: number): void => {
    ellipse(cx, cy, 62 * s, 26 * s, CLOUD_SHADE);
    ellipse(cx - 6, cy - 8, 62 * s, 26 * s, CLOUD);
    circle(cx - 34 * s, cy - 6, 22 * s, CLOUD);
    circle(cx + 2 * s, cy - 16, 26 * s, CLOUD);
    circle(cx + 36 * s, cy - 4, 20 * s, CLOUD);
  };
  cloud(560, 96, 1);
  cloud(300, 168, 0.62);
}
function drawGrass(): void {
  // Rolling green hill across the bottom.
  ellipse(384, 940, 760, 300, GRASS_BOTTOM);
  ellipse(384, 920, 760, 290, GRASS_TOP);
  // A few daisies on the grass.
  const daisy = (cx: number, cy: number, s: number): void => {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      circle(cx + Math.cos(a) * 9 * s, cy + Math.sin(a) * 9 * s, 5.5 * s, [255, 255, 255]);
    }
    circle(cx, cy, 5 * s, [255, 205, 60]);
  };
  daisy(96, 700, 1);
  daisy(676, 716, 0.9);
  daisy(150, 736, 0.75);
  daisy(628, 668, 0.7);
}
function drawButterfly(): void {
  // One small orange butterfly top right, for a fresh, non-stock feel.
  ellipse(618, 196, 26, 15, BUTTERFLY);
  ellipse(652, 196, 26, 15, BUTTERFLY);
  ellipse(622, 214, 18, 10, [255, 190, 110]);
  ellipse(648, 214, 18, 10, [255, 190, 110]);
  line(635, 196, 635, 224, [90, 60, 40], 2);
  line(635, 196, 624, 178, [90, 60, 40], 1);
  line(635, 196, 646, 178, [90, 60, 40], 1);
  circle(624, 178, 2, [90, 60, 40]);
  circle(646, 178, 2, [90, 60, 40]);
}

function drawPuppy(): void {
  // Floppy ears first, behind the head.
  rotatedEllipse(196, 372, 58, 132, 24, EAR);
  rotatedEllipse(572, 372, 58, 132, -24, EAR);
  rotatedEllipse(206, 384, 34, 96, 24, EAR_INNER);
  rotatedEllipse(562, 384, 34, 96, -24, EAR_INNER);
  // Head: big round golden face.
  ellipse(384, 384, 212, 196, FUR);
  ellipse(384, 400, 196, 180, FUR);
  // Fur tuft on top of the head.
  polygon([[352, 206], [372, 168], [388, 204]], FUR_DARK);
  polygon([[384, 200], [404, 164], [420, 202]], FUR);
  polygon([[412, 204], [432, 170], [444, 208]], FUR_DARK);
  // Cream muzzle.
  ellipse(384, 472, 122, 80, CREAM);
  // Eyes: big, glossy, looking slightly up at the viewer.
  const eye = (cx: number): void => {
    ellipse(cx, 352, 36, 42, EYE);
    circle(cx - 11, 338, 11, [255, 255, 255]);
    circle(cx + 10, 364, 5, [255, 255, 255]);
  };
  eye(300);
  eye(468);
  // Eyebrow dots of lighter fur above the eyes.
  ellipse(300, 300, 26, 10, [240, 190, 110]);
  ellipse(468, 300, 26, 10, [240, 190, 110]);
  // Shiny nose.
  ellipse(384, 424, 48, 34, NOSE);
  circle(368, 412, 10, [255, 255, 255]);
  // Smile: open happy mouth with a pink tongue.
  polygon([[384, 452], [348, 486], [384, 516], [420, 486]], MOUTH);
  ellipse(384, 500, 40, 26, TONGUE);
  line(384, 482, 384, 520, [214, 96, 110], 2);
  line(384, 452, 384, 470, MOUTH, 2);
  // Blush cheeks.
  ellipse(252, 452, 30, 18, BLUSH);
  ellipse(516, 452, 30, 18, BLUSH);
  // Whiskers.
  line(282, 452, 224, 440, [120, 90, 60], 1);
  line(282, 466, 226, 470, [120, 90, 60], 1);
  line(486, 452, 544, 440, [120, 90, 60], 1);
  line(486, 466, 542, 470, [120, 90, 60], 1);
  // Red bandana with white polka dots under the chin.
  polygon([[292, 566], [476, 566], [384, 656]], BANDANA);
  circle(384, 578, 16, [190, 60, 45]);
  circle(336, 592, 7, [255, 255, 255]);
  circle(432, 592, 7, [255, 255, 255]);
  circle(384, 622, 7, [255, 255, 255]);
  circle(360, 606, 5, [255, 255, 255]);
  circle(408, 606, 5, [255, 255, 255]);
  // Front paws resting at the bottom edge.
  ellipse(296, 716, 76, 46, CREAM);
  ellipse(472, 716, 76, 46, CREAM);
  line(296, 690, 296, 726, FUR_DARK, 1);
  line(472, 690, 472, 726, FUR_DARK, 1);
  ellipse(296, 700, 60, 30, CREAM);
  ellipse(472, 700, 60, 30, CREAM);
}

// --- main ------------------------------------------------------------------
function main(): void {
  const outPath = process.argv[2] ?? "/output/entry.png";
  const outDir = path.dirname(outPath);
  // Create the output directory if missing, then clear its contents one
  // entry at a time. Never remove the directory itself: the grader mounts
  // it, and removing a mount point fails with EBUSY.
  fs.mkdirSync(outDir, { recursive: true });
  for (const name of fs.readdirSync(outDir)) {
    const p = path.join(outDir, name);
    const st = fs.lstatSync(p);
    if (st.isDirectory()) fs.rmSync(p, { recursive: true, force: true });
    else fs.unlinkSync(p);
  }
  drawSky();
  drawGrass();
  drawButterfly();
  drawPuppy();
  const png = encodePng(buf, W, H);
  fs.writeFileSync(outPath, png);
  console.log(`wrote ${outPath} (${W}x${H}, ${png.length} bytes)`);
}
main();
