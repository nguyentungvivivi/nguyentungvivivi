import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(__dirname, 'config.json');
const DATA_PATH = path.join(__dirname, 'data', 'github.json');
const CARDS_DIR = path.join(__dirname, 'cards');
const README_PATH = path.join(ROOT, 'README.md');
const FONT_FILES_DIR = path.join(
  ROOT,
  'node_modules',
  '@fontsource',
  'jetbrains-mono',
  'files'
);

// ─────────────────────────────────────────────────────────────────────────────
// Utilities
// ─────────────────────────────────────────────────────────────────────────────

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(str) {
  return crypto.createHash('sha256').update(String(str)).digest().readUInt32BE(0);
}

function shortHash(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex').slice(0, 7);
}

function formatNum(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function fmtShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

function fmtYearDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

function wrapText(text, maxChars, maxLines = 3) {
  const words = String(text || '').trim().split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    if (!line) {
      line = w;
    } else if ((line + ' ' + w).length <= maxChars) {
      line += ' ' + w;
    } else {
      lines.push(line);
      line = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  const used = lines.join(' ').split(/\s+/).filter(Boolean).length;
  if (lines.length < maxLines && line) {
    const rest = words.slice(used).join(' ');
    let last = rest.length > maxChars ? rest.slice(0, maxChars - 1).trimEnd() + '…' : rest;
    if (last) lines.push(last);
  }
  return lines.slice(0, maxLines);
}

// ─────────────────────────────────────────────────────────────────────────────
// Font Subsetting (JetBrains Mono embedded as base64 woff2 per card)
// ─────────────────────────────────────────────────────────────────────────────

const fontBuffers = new Map();
const subsetCache = new Map();

async function getSourceFont(subset, weight) {
  const key = `${subset}-${weight}`;
  if (!fontBuffers.has(key)) {
    const file = path.join(FONT_FILES_DIR, `jetbrains-mono-${subset}-${weight}-normal.woff2`);
    fontBuffers.set(key, await fs.readFile(file));
  }
  return fontBuffers.get(key);
}

async function buildFontFaceCSS(text) {
  const chars = [...new Set([...String(text), ' '])].sort().join('');
  const hasNonAscii = /[^\x20-\x7E]/.test(chars);
  const hasVietnamese = /[\u00C0-\u024F\u1E00-\u1EFF]/.test(chars);

  const subsets = ['latin'];
  if (hasVietnamese) {
    subsets.push('latin-ext', 'vietnamese');
  } else if (hasNonAscii) {
    subsets.push('latin-ext');
  }

  const unicodeRanges = {
    latin:
      'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
    'latin-ext':
      'U+0100-02AF,U+0304,U+0308,U+0329,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
    vietnamese:
      'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB',
  };

  const rules = [];
  for (const weight of [400, 700]) {
    for (const sub of subsets) {
      const cacheKey = `${sub}|${weight}|${chars}`;
      let b64 = subsetCache.get(cacheKey);
      if (!b64) {
        const src = await getSourceFont(sub, weight);
        const out = await subsetFont(src, chars, { targetFormat: 'woff2' });
        b64 = Buffer.from(out).toString('base64');
        subsetCache.set(cacheKey, b64);
      }
      if (!b64) continue;
      const range = subsets.length > 1 ? `unicode-range:${unicodeRanges[sub]};` : '';
      rules.push(
        `@font-face{font-family:"JetBrains Mono";font-style:normal;font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${b64}) format("woff2");${range}}`
      );
    }
  }
  return rules.join('\n');
}

// ─────────────────────────────────────────────────────────────────────────────
// Icons (simple-icons with crisp 24x24 line-icon fallbacks)
// ─────────────────────────────────────────────────────────────────────────────

const LINE_ICONS = {
  linkedin: (color) =>
    `<g fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">` +
    `<rect x="3" y="3" width="18" height="18" rx="3.5"/>` +
    `<line x1="8" y1="10.5" x2="8" y2="16.5"/>` +
    `<circle cx="8" cy="7.5" r="0.7" fill="${color}" stroke="none"/>` +
    `<path d="M12 16.5v-6m0 2.2c0-1.4 1.1-2.2 2.4-2.2s2.1.8 2.1 2.4v3.6"/>` +
    `</g>`,
  email: (color) =>
    `<g fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">` +
    `<rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/>` +
    `<polyline points="3,6 12,13 21,6"/>` +
    `</g>`,
  mail: (color) => LINE_ICONS.email(color),
  globe: (color) =>
    `<g fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">` +
    `<circle cx="12" cy="12" r="9"/>` +
    `<line x1="3" y1="12" x2="21" y2="12"/>` +
    `<path d="M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>` +
    `</g>`,
  code: (color) =>
    `<g fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
    `<polyline points="8,7 3,12 8,17"/>` +
    `<polyline points="16,7 21,12 16,17"/>` +
    `<line x1="14" y1="5" x2="10" y2="19"/>` +
    `</g>`,
};

function renderIcon(slug, size, color) {
  const norm = String(slug || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (norm && !LINE_ICONS[norm]) {
    const key = 'si' + norm.charAt(0).toUpperCase() + norm.slice(1);
    const icon = simpleIcons[key];
    if (icon?.path) {
      const scale = size / 24;
      return `<g transform="scale(${scale.toFixed(4)})"><path d="${esc(icon.path)}" fill="${color}"/></g>`;
    }
  }
  const fn = LINE_ICONS[norm] || LINE_ICONS.code;
  const scale = size / 24;
  return `<g transform="scale(${scale.toFixed(4)})">${fn(color)}</g>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// 5x7 Pixel Font (A-Z, 0-9, punctuation)
// ─────────────────────────────────────────────────────────────────────────────

const PIXEL_FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  _: ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function textToPixelMatrix(text) {
  const clean = stripAccents(text).toUpperCase().slice(0, 8);
  const rows = Array.from({ length: 7 }, () => []);
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const glyph = PIXEL_FONT_5X7[ch] || PIXEL_FONT_5X7[' '];
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        rows[r].push(glyph[r][c] === '1');
      }
      if (i < clean.length - 1) rows[r].push(false);
    }
  }
  return rows;
}

// ─────────────────────────────────────────────────────────────────────────────
// Photo -> 40x40 rounded-square grid (7 shades + empty background)
// ─────────────────────────────────────────────────────────────────────────────

async function buildPortraitGrid(photoPath, cropCfg = {}) {
  const GRID = 40;
  const fullPath = path.isAbsolute(photoPath) ? photoPath : path.join(ROOT, photoPath);

  try {
    await fs.access(fullPath);
  } catch {
    return null;
  }

  const meta = await sharp(fullPath).rotate().toBuffer({ resolveWithObject: true });
  const srcRaw = await sharp(meta.data)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { data: px, info } = srcRaw;
  const W = info.width;
  const H = info.height;
  const alphaThresh = cropCfg.alphaThreshold ?? 24;
  const whiteThresh = cropCfg.threshold ?? 0.92;
  const padFrac = cropCfg.padding ?? 0.04;

  // Check if image has meaningful transparency
  let transparentCount = 0;
  for (let i = 3; i < px.length; i += 4) {
    if (px[i] < alphaThresh) transparentCount++;
  }
  const hasAlphaBg = transparentCount > W * H * 0.05;

  // Estimate border background RGB (for opaque plain-background photos)
  let bgR = 255;
  let bgG = 255;
  let bgB = 255;
  let bgSamples = [];
  const step = Math.max(1, Math.floor(Math.min(W, H) / 40));
  for (let x = 0; x < W; x += step) {
    for (const y of [0, 1, H - 2, H - 1]) {
      const idx = (y * W + x) * 4;
      if (px[idx + 3] >= alphaThresh) bgSamples.push([px[idx], px[idx + 1], px[idx + 2]]);
    }
  }
  if (bgSamples.length > 0) {
    const rArr = bgSamples.map((s) => s[0]).sort((a, b) => a - b);
    const gArr = bgSamples.map((s) => s[1]).sort((a, b) => a - b);
    const bArr = bgSamples.map((s) => s[2]).sort((a, b) => a - b);
    const mid = Math.floor(rArr.length / 2);
    bgR = rArr[mid];
    bgG = gArr[mid];
    bgB = bArr[mid];
  }

  // Border variance tells us whether the background is plain/solid
  let closeBorder = 0;
  for (const [r, g, b] of bgSamples) {
    const dist = Math.hypot(r - bgR, g - bgG, b - bgB);
    if (dist < 42) closeBorder++;
  }
  const hasPlainOpaqueBg = !hasAlphaBg && bgSamples.length > 0 && closeBorder / bgSamples.length > 0.72;

  const isBgPixel = (r, g, b, a) => {
    if (a < alphaThresh) return true;
    if (hasPlainOpaqueBg) {
      const dist = Math.hypot(r - bgR, g - bgG, b - bgB);
      if (dist < 34) return true;
      const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      if (bgR > 235 && bgG > 235 && bgB > 235 && lum > whiteThresh) return true;
    }
    return false;
  };

  let small;
  if (hasAlphaBg || hasPlainOpaqueBg) {
    // Find bounding box of foreground subject
    let minX = W;
    let minY = H;
    let maxX = 0;
    let maxY = 0;
    let fgCount = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        if (!isBgPixel(px[i], px[i + 1], px[i + 2], px[i + 3])) {
          fgCount++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (fgCount > 50 && maxX > minX && maxY > minY) {
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const side = Math.ceil(Math.max(bw, bh) * (1 + padFrac * 2));
      const cx = Math.round((minX + maxX) / 2);
      const cy = Math.round((minY + maxY) / 2);
      const left = Math.max(0, Math.min(W - 1, cx - Math.floor(side / 2)));
      const top = Math.max(0, Math.min(H - 1, cy - Math.floor(side / 2)));
      const extractW = Math.min(side, W - left);
      const extractH = Math.min(side, H - top);

      small = await sharp(meta.data)
        .ensureAlpha()
        .extract({ left, top, width: extractW, height: extractH })
        .resize(GRID, GRID, {
          fit: 'contain',
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
        .raw()
        .toBuffer({ resolveWithObject: true });
    } else {
      small = await sharp(meta.data)
        .ensureAlpha()
        .resize(GRID, GRID, { fit: 'cover', position: 'attention' })
        .raw()
        .toBuffer({ resolveWithObject: true });
    }
  } else {
    // Full-bleed portrait photo -> smart face/attention crop to 40x40
    small = await sharp(meta.data)
      .ensureAlpha()
      .resize(GRID, GRID, { fit: 'cover', position: 'attention' })
      .raw()
      .toBuffer({ resolveWithObject: true });
  }

  // Convert 40x40 pixels to luminance & classify background
  const cells = new Array(GRID * GRID);
  const fgLums = [];

  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const idx = (y * GRID + x) * 4;
      const r = small.data[idx];
      const g = small.data[idx + 1];
      const b = small.data[idx + 2];
      const a = small.data[idx + 3];
      const bg = isBgPixel(r, g, b, a);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      cells[y * GRID + x] = { x, y, bg, lum };
      if (!bg) fgLums.push(lum);
    }
  }

  // Percentile contrast stretch so details pop cleanly into 7 shades
  fgLums.sort((a, b) => a - b);
  const pLow = fgLums.length ? fgLums[Math.floor(fgLums.length * 0.03)] : 0;
  const pHigh = fgLums.length ? fgLums[Math.floor(fgLums.length * 0.97)] : 255;
  const span = Math.max(20, pHigh - pLow);

  return cells.map((c) => {
    if (c.bg) return { x: c.x, y: c.y, shade: -1 };
    const norm = Math.max(0, Math.min(1, (c.lum - pLow) / span));
    // Non-linear slight gamma so dark eyes/glasses sit cleanly in top dark shades
    const curved = Math.pow(norm, 0.92);
    // shade 0 = brightest, shade 6 = darkest
    const shade = Math.max(0, Math.min(6, Math.round((1 - curved) * 6)));
    return { x: c.x, y: c.y, shade };
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Sample Data (used strictly when profile/data/github.json is absent)
// ─────────────────────────────────────────────────────────────────────────────

function buildSampleData(username) {
  const rng = mulberry32(hashSeed(`sample-${username}`));
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  // Build 365 days ending today
  const days = [];
  const totalDays = 365;
  const start = new Date(today.getTime() - (totalDays - 1) * 86400000);

  for (let i = 0; i < totalDays; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    const iso = d.toISOString().slice(0, 10);
    const wd = d.getUTCDay();
    const isLongest = i >= 198 && i <= 218; // 21-day sample streak
    const isCurrent = i >= totalDays - 5; // 5-day sample current streak

    let count = 0;
    if (isLongest) {
      count = 2 + Math.floor(rng() * 7);
    } else if (isCurrent) {
      count = 1 + Math.floor(rng() * 5);
    } else {
      const chance = wd === 0 || wd === 6 ? 0.36 : 0.62;
      if (rng() < chance) {
        count = 1 + Math.floor(Math.pow(rng(), 1.8) * 10);
      }
    }

    const level =
      count === 0 ? 0 : count <= 2 ? 1 : count <= 4 ? 2 : count <= 7 ? 3 : 4;

    days.push({ date: iso, count, level, weekday: wd });
  }

  return {
    source: 'sample',
    isSample: true,
    username,
    stats: {
      commits: 412,
      pullRequests: 24,
      issues: 17,
      stars: 18,
      repos: 9,
      followers: 12,
    },
    languages: [
      { name: 'JavaScript', color: '#F1E05A', size: 46000, percent: 46 },
      { name: 'Python', color: '#3572A5', size: 28000, percent: 28 },
      { name: 'HTML', color: '#E34C26', size: 14000, percent: 14 },
      { name: 'CSS', color: '#563D7C', size: 8000, percent: 8 },
      { name: 'Shell', color: '#89E051', size: 4000, percent: 4 },
    ],
    calendar: {
      totalContributions: days.reduce((s, d) => s + d.count, 0),
      days,
    },
  };
}

function computeStreaks(days) {
  if (!days?.length) {
    return {
      total: 0,
      firstDate: '',
      lastDate: '',
      longest: { count: 0, start: '', end: '', dates: new Set() },
      current: { count: 0, start: '', end: '' },
    };
  }

  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const total = sorted.reduce((s, d) => s + (d.count || 0), 0);

  // Longest streak
  let best = { count: 0, start: '', end: '', startIdx: -1, endIdx: -1 };
  let run = 0;
  let runStartIdx = 0;
  for (let i = 0; i < sorted.length; i++) {
    if ((sorted[i].count || 0) > 0) {
      if (run === 0) runStartIdx = i;
      run++;
      if (run > best.count) {
        best = {
          count: run,
          start: sorted[runStartIdx].date,
          end: sorted[i].date,
          startIdx: runStartIdx,
          endIdx: i,
        };
      }
    } else {
      run = 0;
    }
  }
  const longestDates = new Set();
  if (best.count > 0) {
    for (let i = best.startIdx; i <= best.endIdx; i++) longestDates.add(sorted[i].date);
  }

  // Current streak (allow today to still be 0 if yesterday had contributions)
  let endIdx = sorted.length - 1;
  if ((sorted[endIdx].count || 0) === 0 && endIdx > 0 && (sorted[endIdx - 1].count || 0) > 0) {
    endIdx--;
  }
  let curCount = 0;
  let curStartIdx = endIdx;
  for (let i = endIdx; i >= 0; i--) {
    if ((sorted[i].count || 0) > 0) {
      curCount++;
      curStartIdx = i;
    } else {
      break;
    }
  }

  return {
    total,
    firstDate: sorted[0].date,
    lastDate: sorted[sorted.length - 1].date,
    longest: { count: best.count, start: best.start, end: best.end, dates: longestDates },
    current: {
      count: curCount,
      start: curCount > 0 ? sorted[curStartIdx].date : '',
      end: curCount > 0 ? sorted[endIdx].date : '',
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// SVG Envelope Helper
// ─────────────────────────────────────────────────────────────────────────────

function cardShell({ width, height, title, theme, extraCSS, body, fontCSS }) {
  const css = `
${fontCSS}
svg { font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace; }
.t-main { fill: ${theme.text}; }
.t-sec { fill: ${theme.secondary}; }
.t-acc { fill: ${theme.squares[3]}; }
.t-acc-hi { fill: ${theme.squares[4]}; }
.b-box { transform-box: fill-box; transform-origin: center; }
${extraCSS}
@media (prefers-reduced-motion: reduce) {
  * { animation: none !important; }
}
`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">
<title>${esc(title)}</title>
<style><![CDATA[${css}]]></style>
<rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="14" fill="${theme.card}" stroke="${theme.border}" stroke-width="1.5"/>
${body}
</svg>
`;
}

function cornerMotif(x, y, theme) {
  return (
    `<rect x="${x}" y="${y}" width="8" height="8" rx="2" fill="${theme.squares[1]}"/>` +
    `<rect x="${x + 12}" y="${y}" width="8" height="8" rx="2" fill="${theme.squares[2]}"/>` +
    `<rect x="${x + 24}" y="${y}" width="8" height="8" rx="2" fill="${theme.squares[3]}"/>`
  );
}

function sampleBadge(x, y, theme, isSample) {
  if (!isSample) return { svg: '', text: '' };
  const label = 'SAMPLE DATA';
  const w = 92;
  return {
    text: label,
    svg:
      `<g>` +
      `<rect x="${x}" y="${y}" width="${w}" height="20" rx="5" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>` +
      `<rect x="${x + 7}" y="${y + 7}" width="6" height="6" rx="1.5" fill="${theme.squares[3]}"/>` +
      `<text x="${x + 18}" y="${y + 13.5}" font-size="9.5" font-weight="700" fill="${theme.secondary}" letter-spacing="0.4">${label}</text>` +
      `</g>`,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Keyframe Bucket Builders (keep CSS compact & perfectly synchronized)
// ─────────────────────────────────────────────────────────────────────────────

function popBucketsCSS(prefix, count, dur, { buildStart = 2, buildSpan = 20, clearStart = 87, clearSpan = 6 } = {}) {
  const kf = [];
  for (let i = 0; i < count; i++) {
    const t = count > 1 ? i / (count - 1) : 0;
    const s = +(buildStart + t * buildSpan).toFixed(2);
    const p = +(s + 3.2).toFixed(2);
    const e = +(s + 5.8).toFixed(2);
    const cs = +(clearStart + t * clearSpan).toFixed(2);
    const ce = +(Math.min(99, cs + 4.2)).toFixed(2);
    kf.push(
      `@keyframes ${prefix}${i}{` +
        `0%,${s}%{opacity:0;transform:scale(0.25)}` +
        `${p}%{opacity:1;transform:scale(1.16)}` +
        `${e}%,${cs}%{opacity:1;transform:scale(1)}` +
        `${ce}%,100%{opacity:0;transform:scale(0.25)}` +
        `}` +
        `.${prefix}${i}{animation:${prefix}${i} ${dur}s ease-in-out infinite}`
    );
  }
  return `@media (prefers-reduced-motion: no-preference){${kf.join('')}}`;
}

function fadeBucketsCSS(prefix, count, dur, { buildStart = 4, buildSpan = 18, clearStart = 87, clearSpan = 5 } = {}) {
  const kf = [];
  for (let i = 0; i < count; i++) {
    const t = count > 1 ? i / (count - 1) : 0;
    const s = +(buildStart + t * buildSpan).toFixed(2);
    const e = +(s + 4.5).toFixed(2);
    const cs = +(clearStart + t * clearSpan).toFixed(2);
    const ce = +(Math.min(99, cs + 4.5)).toFixed(2);
    kf.push(
      `@keyframes ${prefix}${i}{` +
        `0%,${s}%{opacity:0;transform:translateY(6px)}` +
        `${e}%,${cs}%{opacity:1;transform:translateY(0)}` +
        `${ce}%,100%{opacity:0;transform:translateY(-4px)}` +
        `}` +
        `.${prefix}${i}{animation:${prefix}${i} ${dur}s ease-out infinite}`
    );
  }
  return `@media (prefers-reduced-motion: no-preference){${kf.join('')}}`;
}

function resolveTheme(config) {
  const name = process.env.PROFILE_THEME || config.activeTheme || 'red';
  if (config.themes && config.themes[name]) {
    return { name, palette: config.themes[name] };
  }
  if (config.themes) {
    const firstKey = Object.keys(config.themes)[0];
    if (firstKey) {
      console.warn(`Theme "${name}" not found in config.themes — falling back to "${firstKey}".`);
      return { name: firstKey, palette: config.themes[firstKey] };
    }
  }
  return { name: 'custom', palette: config.theme };
}

// ─────────────────────────────────────────────────────────────────────────────
// CARD 1: Header (1280 x 420)
// ─────────────────────────────────────────────────────────────────────────────

async function renderHeaderCard(config, data, mode, portraitCells, activeTheme) {
  const theme = activeTheme[mode];
  const W = 1280;
  const H = 420;
  const DUR = 12;

  const eyebrow = `// @${config.username} · profile`;
  const roleLines = wrapText(config.role, 66, 2);
  const location = config.location || '';
  const metaText = `${data.isSample ? 'sample stats' : `${formatNum(data.stats.repos)} repos · ${formatNum(data.stats.followers)} followers`}`;
  const allText = [eyebrow, ...roleLines, location, metaText, 'PORTRAIT 40x40'].join(' ');
  const fontCSS = await buildFontFaceCSS(allText);

  // Left: 40x40 portrait grid
  const pX = 36;
  const pY = 30;
  const cell = 7;
  const gap = 2;
  const pFrame = 40 * (cell + gap) - gap; // 358

  const PORTRAIT_BUCKETS = 16;
  const portraitRects = [];
  if (portraitCells) {
    for (const c of portraitCells) {
      const rx = pX + c.x * (cell + gap);
      const ry = pY + c.y * (cell + gap);
      const bucket = Math.min(
        PORTRAIT_BUCKETS - 1,
        Math.floor(((c.x + c.y) / 78) * PORTRAIT_BUCKETS)
      );
      if (c.shade < 0) {
        portraitRects.push(
          `<rect class="b-box hp${bucket}" x="${rx}" y="${ry}" width="${cell}" height="${cell}" rx="1.8" fill="${theme.squares[0]}"/>`
        );
      } else {
        // Flip shade polarity between light and dark mode so it always reads as a face!
        const shadeIdx = mode === 'dark' ? 6 - c.shade : c.shade;
        const fill = theme.portrait[shadeIdx];
        portraitRects.push(
          `<rect class="b-box hp${bucket}" x="${rx}" y="${ry}" width="${cell}" height="${cell}" rx="1.8" fill="${fill}"/>`
        );
      }
    }
  } else {
    // Fallback geometric sun/face emblem if no photo file exists
    const rng = mulberry32(hashSeed(config.username));
    for (let y = 0; y < 40; y++) {
      for (let x = 0; x < 40; x++) {
        const rx = pX + x * (cell + gap);
        const ry = pY + y * (cell + gap);
        const d = Math.hypot(x - 19.5, y - 19.5);
        const bucket = Math.min(PORTRAIT_BUCKETS - 1, Math.floor(((x + y) / 78) * PORTRAIT_BUCKETS));
        let fill = theme.squares[0];
        if (d < 14) {
          const s = Math.min(6, Math.max(0, Math.floor((1 - d / 14) * 5 + rng() * 1.5)));
          fill = theme.portrait[mode === 'dark' ? 6 - s : s];
        }
        portraitRects.push(
          `<rect class="b-box hp${bucket}" x="${rx}" y="${ry}" width="${cell}" height="${cell}" rx="1.8" fill="${fill}"/>`
        );
      }
    }
  }

  // Right: 5x7 pixel font name on contribution-style square grid
  const nX = 434;
  const nY = 74;
  const gridMaxW = W - nX - 40; // 806
  const mat = textToPixelMatrix(config.name || config.username);
  const nameCols = mat[0].length;
  const padCols = Math.max(3, Math.floor((Math.max(44, nameCols + 8) - nameCols) / 2));
  const totalCols = nameCols + padCols * 2;
  const totalRows = 11; // 2 top + 7 glyph + 2 bottom

  const nGap = 3;
  const nCell = Math.min(16, Math.max(9, Math.floor((gridMaxW - (totalCols - 1) * nGap) / totalCols)));
  const gridW = totalCols * (nCell + nGap) - nGap;
  const gridH = totalRows * (nCell + nGap) - nGap;
  const offsetX = nX + Math.floor((gridMaxW - gridW) / 2);

  const rng = mulberry32(hashSeed(`header-grid-${config.username}-${config.name}`));
  const bgCells = [];
  const litCells = [];
  const BG_BUCKETS = 12;
  const NAME_BUCKETS = 16;

  // Background contribution graph squares (visible first, then stay muted)
  // Name squares pop in from left-to-right on top, then a soft light sweeps across them!
  for (let r = 0; r < totalRows; r++) {
    for (let c = 0; c < totalCols; c++) {
      const gx = offsetX + c * (nCell + nGap);
      const gy = nY + r * (nCell + nGap);
      const isName =
        r >= 2 && r < 9 && c >= padCols && c < padCols + nameCols && mat[r - 2][c - padCols];

      const bgLvl = rng() < 0.42 ? 0 : rng() < 0.78 ? 1 : 2;
      const muted = theme.gridMuted || [theme.squares[0], theme.squares[1]];
      const bgFill = bgLvl === 0 ? theme.squares[0] : bgLvl === 1 ? muted[0] : muted[1];
      const bgB = Math.floor(rng() * BG_BUCKETS);
      bgCells.push(
        `<rect class="b-box hbg${bgB}" x="${gx}" y="${gy}" width="${nCell}" height="${nCell}" rx="${Math.max(2, nCell * 0.22).toFixed(1)}" fill="${bgFill}"/>`
      );

      if (isName) {
        const nb = Math.min(NAME_BUCKETS - 1, Math.floor((c / Math.max(1, totalCols - 1)) * NAME_BUCKETS));
        const sweepColor = theme.shimmer || (mode === 'dark' ? '#FFFFFF' : theme.squares[4]);
        litCells.push(
          `<rect class="b-box hnm${nb}" x="${gx}" y="${gy}" width="${nCell}" height="${nCell}" rx="${Math.max(2, nCell * 0.22).toFixed(1)}" fill="${theme.squares[3]}"/>` +
          `<rect class="b-box hsw${nb}" x="${gx}" y="${gy}" width="${nCell}" height="${nCell}" rx="${Math.max(2, nCell * 0.22).toFixed(1)}" fill="${sweepColor}" opacity="0"/>`
        );
      }
    }
  }

  // Keyframes for header
  const kf = [];
  // Portrait ripple
  for (let i = 0; i < PORTRAIT_BUCKETS; i++) {
    const t = i / (PORTRAIT_BUCKETS - 1);
    const s = +(1 + t * 15).toFixed(2);
    const p = +(s + 3).toFixed(2);
    const e = +(s + 5.5).toFixed(2);
    const cs = +(88 + t * 5).toFixed(2);
    const ce = +(Math.min(99, cs + 4)).toFixed(2);
    kf.push(
      `@keyframes hp${i}{0%,${s}%{opacity:0;transform:scale(0.2)}${p}%{opacity:1;transform:scale(1.18)}${e}%,${cs}%{opacity:1;transform:scale(1)}${ce}%,100%{opacity:0;transform:scale(0.2)}}.hp${i}{animation:hp${i} ${DUR}s ease-in-out infinite}`
    );
  }
  // Random background contribution grid appears first (0%..8%), stays muted
  for (let i = 0; i < BG_BUCKETS; i++) {
    const t = i / (BG_BUCKETS - 1);
    const s = +(0.5 + t * 7).toFixed(2);
    const e = +(s + 4).toFixed(2);
    const cs = +(89 + t * 4).toFixed(2);
    const ce = +(Math.min(99, cs + 4)).toFixed(2);
    kf.push(
      `@keyframes hbg${i}{0%,${s}%{opacity:0;transform:scale(0.4)}${e}%,${cs}%{opacity:1;transform:scale(1)}${ce}%,100%{opacity:0;transform:scale(0.4)}}.hbg${i}{animation:hbg${i} ${DUR}s ease-out infinite}`
    );
  }
  // Name squares light up left-to-right (10%..26%) + soft hold shimmer
  for (let i = 0; i < NAME_BUCKETS; i++) {
    const t = i / (NAME_BUCKETS - 1);
    const s = +(9 + t * 14).toFixed(2);
    const p = +(s + 2.8).toFixed(2);
    const e = +(s + 5.2).toFixed(2);
    const cs = +(87 + t * 5).toFixed(2);
    const ce = +(Math.min(99, cs + 4)).toFixed(2);
    kf.push(
      `@keyframes hnm${i}{0%,${s}%{opacity:0;transform:scale(0.3)}${p}%{opacity:1;transform:scale(1.18)}${e}%,${cs}%{opacity:1;transform:scale(1)}${ce}%,100%{opacity:0;transform:scale(0.3)}}.hnm${i}{animation:hnm${i} ${DUR}s ease-in-out infinite}`
    );
    // Soft light sweep traveling left -> right across the name during hold phase!
    const w0 = +(42 + t * 18).toFixed(2);
    const w1 = +(w0 + 3.5).toFixed(2);
    const w2 = +(w0 + 8).toFixed(2);
    kf.push(
      `@keyframes hsw${i}{0%,${w0}%{opacity:0}${w1}%{opacity:${mode === 'dark' ? '0.68' : '0.58'}}${w2}%,100%{opacity:0}}.hsw${i}{animation:hsw${i} ${DUR}s ease-in-out infinite}`
    );
  }

  const textFade = fadeBucketsCSS('htx', 3, DUR, { buildStart: 16, buildSpan: 8, clearStart: 88, clearSpan: 4 });
  const extraCSS =
    `@media (prefers-reduced-motion: no-preference){${kf.join('')}}` +
    textFade;

  const infoY = nY + gridH + 34;
  const locY = Math.min(H - 74, infoY + roleLines.length * 27 + 10);

  const body = `
<rect x="${pX - 1}" y="${pY - 1}" width="${pFrame + 2}" height="${pFrame + 2}" rx="10" fill="${theme.card}" stroke="${theme.border}" stroke-width="1"/>
<g>${portraitRects.join('')}</g>

<text x="${nX}" y="48" font-size="12.5" font-weight="700" class="t-sec">${esc(eyebrow)}</text>
${cornerMotif(W - 72, 39, theme)}

<g>${bgCells.join('')}</g>
<g>${litCells.join('')}</g>

<g class="htx0">
  ${roleLines
    .map(
      (ln, idx) =>
        `<text x="${nX}" y="${infoY + idx * 26}" font-size="17" font-weight="700" class="t-main">${esc(ln)}</text>`
    )
    .join('')}
</g>

<g class="htx1">
  <rect x="${nX}" y="${locY - 10}" width="11" height="11" rx="2.5" fill="none" stroke="${theme.squares[3]}" stroke-width="1.8"/>
  <rect x="${nX + 3.5}" y="${locY - 6.5}" width="4" height="4" rx="1" fill="${theme.squares[3]}"/>
  <text x="${nX + 19}" y="${locY}" font-size="13.5" class="t-sec">${esc(location)}</text>
</g>

<g class="htx2">
  <line x1="${nX}" y1="${H - 58}" x2="${W - 40}" y2="${H - 58}" stroke="${theme.border}" stroke-width="1"/>
  <rect x="${nX}" y="${H - 41}" width="8" height="8" rx="2" fill="${theme.squares[3]}"/>
  <text x="${nX + 15}" y="${H - 33}" font-size="11.5" font-weight="700" class="t-sec">${esc(metaText)}</text>
  <text x="${W - 40}" y="${H - 33}" text-anchor="end" font-size="11.5" class="t-sec">PORTRAIT 40x40</text>
</g>
`;

  return cardShell({
    width: W,
    height: H,
    title: `${config.fullName || config.name} — GitHub Profile Header`,
    theme,
    extraCSS,
    body,
    fontCSS,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// CARD 2: About (git log --graph, 1280 wide)
// ─────────────────────────────────────────────────────────────────────────────

async function renderAboutCard(config, mode, activeTheme) {
  const theme = activeTheme[mode];
  const entries = config.about || [];
  const W = 1280;
  const rowH = 56;
  const topY = 82;
  const H = topY + Math.max(1, entries.length) * rowH + 46;
  const DUR = 12;

  const heading = '$ git log --graph --oneline --decorate';
  const hashes = entries.map((e) => shortHash(`${e.message}|${e.date}`));
  const headLabel = '(HEAD -> main)';
  const footer = `${entries.length} commits · branch main`;

  const allText = [
    heading,
    headLabel,
    footer,
    ...hashes,
    ...entries.map((e) => `${e.message} ${e.date}`),
  ].join(' ');
  const fontCSS = await buildFontFaceCSS(allText);

  const trunkX = 56;
  const firstNodeY = topY + 18;
  const lastNodeY = topY + (entries.length - 1) * rowH + 18;
  const trunkLen = Math.max(1, lastNodeY - firstNodeY);

  const rowsSvg = entries
    .map((entry, i) => {
      const y = topY + i * rowH;
      const ny = y + 18;
      const hash = hashes[i];
      const isHead = i === 0;
      const colonIdx = entry.message.indexOf(':');
      const prefix = colonIdx > 0 && colonIdx <= 22 ? entry.message.slice(0, colonIdx + 1) : '';
      const restMsg = prefix ? entry.message.slice(prefix.length) : entry.message;

      const node = isHead
        ? `<rect class="b-box gnd${i}" x="${trunkX - 9}" y="${ny - 9}" width="18" height="18" rx="4" fill="${theme.squares[4]}" fill-opacity="0.22"/>` +
          `<rect class="b-box gnd${i}" x="${trunkX - 6}" y="${ny - 6}" width="12" height="12" rx="3" fill="${theme.squares[3]}"/>`
        : `<rect class="b-box gnd${i}" x="${trunkX - 5.5}" y="${ny - 5.5}" width="11" height="11" rx="2.5" fill="${theme.card}" stroke="${theme.squares[2]}" stroke-width="2"/>` +
          `<rect class="b-box gnd${i}" x="${trunkX - 2.5}" y="${ny - 2.5}" width="5" height="5" rx="1" fill="${theme.squares[2]}"/>`;

      const textX = 88;
      const headOffset = isHead ? 132 : 0;
      const headPill = isHead
        ? `<g>` +
          `<rect x="${textX + 76}" y="${ny - 12}" width="122" height="22" rx="5" fill="${theme.squares[3]}" fill-opacity="0.14" stroke="${theme.squares[3]}" stroke-opacity="0.45" stroke-width="1"/>` +
          `<text x="${textX + 137}" y="${ny + 3.5}" text-anchor="middle" font-size="11.5" font-weight="700" class="t-acc">${esc(headLabel)}</text>` +
          `</g>`
        : '';

      const msgX = textX + 76 + headOffset;
      const maxMsgChars = isHead ? 82 : 98;
      const fullClean = (prefix + restMsg).slice(0, maxMsgChars);
      const pfx = prefix && fullClean.startsWith(prefix) ? prefix : '';
      const rst = pfx ? fullClean.slice(pfx.length) : fullClean;

      return `
${node}
<g class="gln${i}">
  <text x="${textX}" y="${ny + 4.5}" font-size="13.5" font-weight="700" class="t-acc">${hash}</text>
  ${headPill}
  <text x="${msgX}" y="${ny + 4.5}" font-size="14" class="t-main">${
    pfx ? `<tspan font-weight="700" class="t-acc-hi">${esc(pfx)}</tspan>` : ''
  }${esc(rst)}</text>
  <text x="${W - 40}" y="${ny + 4.5}" text-anchor="end" font-size="12.5" class="t-sec">${esc(entry.date)}</text>
</g>
${
  i < entries.length - 1
    ? `<line x1="${textX}" y1="${y + rowH - 8}" x2="${W - 40}" y2="${y + rowH - 8}" stroke="${theme.border}" stroke-width="1" stroke-dasharray="3 5" opacity="0.65"/>`
    : ''
}`;
    })
    .join('\n');

  const n = Math.max(1, entries.length);
  const lineCSS = `
@media (prefers-reduced-motion: no-preference) {
  @keyframes trunkDraw {
    0%, 2% { stroke-dashoffset: ${trunkLen}; opacity: 0.25; }
    22%, 87% { stroke-dashoffset: 0; opacity: 1; }
    93%, 100% { stroke-dashoffset: ${trunkLen}; opacity: 0.25; }
  }
  .gtrunk {
    stroke-dasharray: ${trunkLen};
    stroke-dashoffset: 0;
    animation: trunkDraw ${DUR}s ease-in-out infinite;
  }
}
`;
  const extraCSS =
    lineCSS +
    popBucketsCSS('gnd', n, DUR, { buildStart: 2, buildSpan: 17, clearStart: 87, clearSpan: 5 }) +
    fadeBucketsCSS('gln', n, DUR, { buildStart: 4, buildSpan: 18, clearStart: 87, clearSpan: 5 });

  const body = `
<text x="36" y="42" font-size="13" font-weight="700" class="t-sec">${esc(heading)}</text>
${cornerMotif(W - 72, 33, theme)}
<line x1="36" y1="58" x2="${W - 36}" y2="58" stroke="${theme.border}" stroke-width="1"/>

<line class="gtrunk" x1="${trunkX}" y1="${firstNodeY}" x2="${trunkX}" y2="${lastNodeY}" stroke="${theme.squares[2]}" stroke-width="2.5" stroke-linecap="round"/>

${rowsSvg}

<text x="36" y="${H - 22}" font-size="11.5" class="t-sec">${esc(footer)}</text>
`;

  return cardShell({
    width: W,
    height: H,
    title: 'About — git log',
    theme,
    extraCSS,
    body,
    fontCSS,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// CARD 3: Stack (8 square tiles per row, flip in one by one)
// ─────────────────────────────────────────────────────────────────────────────

async function renderStackCard(config, mode, activeTheme) {
  const theme = activeTheme[mode];
  const items = config.stack || [];
  const W = 1280;
  const cols = 8;
  const rows = Math.max(1, Math.ceil(items.length / cols));
  const tileW = 140;
  const tileH = 112;
  const gap = 12;
  const startX = 36;
  const startY = 82;
  const H = startY + rows * tileH + (rows - 1) * gap + 34;
  const DUR = 12;

  const heading = '// stack';
  const countLabel = `${items.length} tools`;
  const allText = [heading, countLabel, ...items.map((i) => i.name)].join(' ');
  const fontCSS = await buildFontFaceCSS(allText);

  const tiles = items
    .map((item, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = startX + col * (tileW + gap);
      const y = startY + row * (tileH + gap);
      const iconSize = 36;
      const iconColor = mode === 'dark' ? theme.text : theme.text;
      const dotColor = theme.squares[1 + ((i * 3) % 4)];

      return `
<g class="b-box st${i}">
  <rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="10" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>
  <rect x="${x + tileW - 14}" y="${y + 10}" width="5" height="5" rx="1.2" fill="${dotColor}"/>
  <g transform="translate(${x + (tileW - iconSize) / 2}, ${y + 22})">
    ${renderIcon(item.icon, iconSize, iconColor)}
  </g>
  <text x="${x + tileW / 2}" y="${y + 84}" text-anchor="middle" font-size="12" font-weight="700" class="t-main">${esc(item.name)}</text>
</g>`;
    })
    .join('\n');

  // Tile flip-in keyframes (scaleX simulates crisp 3D card flip safely in SVG)
  const kf = [];
  const total = Math.max(1, items.length);
  for (let i = 0; i < total; i++) {
    const t = total > 1 ? i / (total - 1) : 0;
    const s = +(2 + t * 20).toFixed(2);
    const p = +(s + 3.2).toFixed(2);
    const e = +(s + 5.8).toFixed(2);
    const cs = +(87 + t * 6).toFixed(2);
    const ce = +(Math.min(99, cs + 4)).toFixed(2);
    kf.push(
      `@keyframes st${i}{` +
        `0%,${s}%{opacity:0;transform:scaleX(0.05) scaleY(0.9)}` +
        `${p}%{opacity:1;transform:scaleX(1.06) scaleY(1.02)}` +
        `${e}%,${cs}%{opacity:1;transform:scaleX(1) scaleY(1)}` +
        `${ce}%,100%{opacity:0;transform:scaleX(0.05) scaleY(0.9)}` +
        `}` +
        `.st${i}{animation:st${i} ${DUR}s ease-in-out infinite}`
    );
  }
  const extraCSS = `@media (prefers-reduced-motion: no-preference){${kf.join('')}}`;

  const body = `
<text x="36" y="42" font-size="13" font-weight="700" class="t-sec">${esc(heading)}</text>
<text x="${W - 88}" y="42" text-anchor="end" font-size="12" class="t-sec">${esc(countLabel)}</text>
${cornerMotif(W - 72, 33, theme)}
<line x1="36" y1="58" x2="${W - 36}" y2="58" stroke="${theme.border}" stroke-width="1"/>
${tiles}
`;

  return cardShell({
    width: W,
    height: H,
    title: 'Tech Stack',
    theme,
    extraCSS,
    body,
    fontCSS,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// CARD 4: Stats (half width 630, stacked block towers on log scale)
// ─────────────────────────────────────────────────────────────────────────────

async function renderStatsCard(config, data, mode, activeTheme) {
  const theme = activeTheme[mode];
  const W = 630;
  const H = 360;
  const DUR = 11;

  const metrics = [
    { label: 'COMMITS', value: data.stats.commits },
    { label: 'PRS', value: data.stats.pullRequests },
    { label: 'ISSUES', value: data.stats.issues },
    { label: 'STARS', value: data.stats.stars },
    { label: 'REPOS', value: data.stats.repos },
  ];

  const badge = sampleBadge(W - 178, 26, theme, Boolean(data.isSample));
  const heading = '// stats';
  const note = 'log scale';
  const allText = [heading, note, badge.text, ...metrics.map((m) => `${m.label} ${formatNum(m.value)}`)].join(' ');
  const fontCSS = await buildFontFaceCSS(allText);

  const MAX_BLOCKS = 10;
  const maxVal = Math.max(10, ...metrics.map((m) => m.value || 0));
  const blockW = 70;
  const blockH = 15;
  const blockGap = 5;
  const baseLineY = 292;
  const colSpan = (W - 72) / metrics.length;

  const towers = [];
  let maxBucket = 0;

  metrics.forEach((m, ci) => {
    const cx = 36 + colSpan * ci + colSpan / 2;
    const x = cx - blockW / 2;
    const v = m.value || 0;
    const count =
      v <= 0
        ? 0
        : Math.max(
            1,
            Math.min(MAX_BLOCKS, Math.round((Math.log10(v + 1) / Math.log10(maxVal + 1)) * MAX_BLOCKS))
          );

    // Ghost background slots so empty height reads like a grid tower
    for (let bi = 0; bi < MAX_BLOCKS; bi++) {
      const y = baseLineY - (bi + 1) * (blockH + blockGap);
      towers.push(
        `<rect x="${x}" y="${y}" width="${blockW}" height="${blockH}" rx="4" fill="${theme.squares[0]}" opacity="0.52"/>`
      );
    }

    // Actual filled blocks dropping in from above
    for (let bi = 0; bi < count; bi++) {
      const y = baseLineY - (bi + 1) * (blockH + blockGap);
      const level = Math.min(4, Math.max(1, 1 + Math.floor((bi / Math.max(1, MAX_BLOCKS - 1)) * 3.8)));
      const fill = theme.squares[level];
      const bucket = ci * 3 + bi;
      if (bucket > maxBucket) maxBucket = bucket;
      towers.push(
        `<rect class="b-box sb${bucket}" x="${x}" y="${y}" width="${blockW}" height="${blockH}" rx="4" fill="${fill}"/>`
      );
    }

    const numY = baseLineY - count * (blockH + blockGap) - 10;
    towers.push(
      `<text class="sv${ci} t-main" x="${cx}" y="${Math.max(82, numY)}" text-anchor="middle" font-size="16" font-weight="700">${formatNum(v)}</text>`
    );
    towers.push(
      `<text x="${cx}" y="${baseLineY + 24}" text-anchor="middle" font-size="11" font-weight="700" class="t-sec" letter-spacing="0.6">${m.label}</text>`
    );
  });

  // Block drop-in keyframes
  const kf = [];
  for (let i = 0; i <= maxBucket; i++) {
    const t = maxBucket > 0 ? i / maxBucket : 0;
    const s = +(2 + t * 20).toFixed(2);
    const p = +(s + 3.2).toFixed(2);
    const e = +(s + 5.6).toFixed(2);
    const cs = +(87 + t * 5).toFixed(2);
    const ce = +(Math.min(99, cs + 4)).toFixed(2);
    kf.push(
      `@keyframes sb${i}{` +
        `0%,${s}%{opacity:0;transform:translateY(-28px) scaleY(0.9)}` +
        `${p}%{opacity:1;transform:translateY(2px) scaleY(0.96)}` +
        `${e}%,${cs}%{opacity:1;transform:translateY(0) scaleY(1)}` +
        `${ce}%,100%{opacity:0;transform:translateY(10px) scale(0.85)}` +
        `}.sb${i}{animation:sb${i} ${DUR}s cubic-bezier(.22,1,.36,1) infinite}`
    );
  }
  const extraCSS =
    `@media (prefers-reduced-motion: no-preference){${kf.join('')}}` +
    fadeBucketsCSS('sv', metrics.length, DUR, { buildStart: 12, buildSpan: 14, clearStart: 87, clearSpan: 4 });

  const body = `
<text x="32" y="40" font-size="13" font-weight="700" class="t-sec">${esc(heading)}</text>
${badge.svg}
${cornerMotif(W - 68, 32, theme)}
<line x1="32" y1="56" x2="${W - 32}" y2="56" stroke="${theme.border}" stroke-width="1"/>
${towers.join('\n')}
<line x1="32" y1="${baseLineY + 2}" x2="${W - 32}" y2="${baseLineY + 2}" stroke="${theme.border}" stroke-width="1.2"/>
<text x="${W - 32}" y="${H - 18}" text-anchor="end" font-size="10.5" class="t-sec">${esc(note)}</text>
`;

  return cardShell({
    width: W,
    height: H,
    title: 'GitHub Stats',
    theme,
    extraCSS,
    body,
    fontCSS,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// CARD 5: Languages (half width 630, 10x10 grid = 1% per square + legend)
// ─────────────────────────────────────────────────────────────────────────────

function allocateHundredSquares(languages) {
  const top = languages.slice(0, 6);
  const rest = languages.slice(6);
  const items = top.map((l) => ({ ...l }));
  const restBytes = rest.reduce((s, l) => s + (l.size || 0), 0);
  if (restBytes > 0) {
    items.push({ name: 'Other', size: restBytes, color: '#888888' });
  }
  const totalBytes = items.reduce((s, l) => s + (l.size || l.percent || 0), 0) || 1;
  const raw = items.map((l) => {
    const share = ((l.size || l.percent || 0) / totalBytes) * 100;
    return { ...l, share, base: Math.floor(share), rem: share - Math.floor(share) };
  });
  let sum = raw.reduce((s, l) => s + l.base, 0);
  const order = [...raw].sort((a, b) => b.rem - a.rem);
  for (let i = 0; sum < 100 && i < order.length; i++) {
    order[i].base += 1;
    sum += 1;
  }
  return raw.filter((r) => r.base > 0);
}

async function renderLanguagesCard(config, data, mode, activeTheme) {
  const theme = activeTheme[mode];
  const W = 630;
  const H = 360;
  const DUR = 12;

  const badge = sampleBadge(W - 178, 26, theme, Boolean(data.isSample));
  const heading = '// languages';
  const langs = allocateHundredSquares(data.languages || []);

  // Harmonious palette anchored to the active theme ramp
  const palette = theme.languages || (
    mode === 'dark'
      ? [theme.squares[4], theme.squares[3], theme.portrait[5] || theme.squares[2], theme.squares[2], theme.secondary]
      : [theme.squares[3], theme.squares[4], theme.squares[2], theme.portrait[4] || theme.squares[3], theme.secondary, theme.squares[1]]
  );

  langs.forEach((l, i) => {
    l.fill = palette[i % palette.length];
  });

  const allText = [heading, badge.text, '1 square = 1%', ...langs.map((l) => `${l.name} ${l.base}%`)].join(' ');
  const fontCSS = await buildFontFaceCSS(allText);

  // Build flat 100-cell list
  const cells = [];
  for (const l of langs) {
    for (let k = 0; k < l.base; k++) cells.push(l);
  }
  while (cells.length < 100) cells.push({ fill: theme.squares[0] });

  const gx = 32;
  const gy = 84;
  const sq = 20;
  const gap = 4;
  const BUCKETS = 25;

  const gridSvg = cells
    .map((c, idx) => {
      const col = idx % 10;
      const row = Math.floor(idx / 10);
      const x = gx + col * (sq + gap);
      const y = gy + row * (sq + gap);
      const bucket = Math.floor((idx / 100) * BUCKETS);
      return `<rect class="b-box lsq${bucket}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="4" fill="${c.fill}"/>`;
    })
    .join('\n');

  const lx = 304;
  const ly = 96;
  const legendSvg = langs
    .map((l, i) => {
      const y = ly + i * 33;
      return `
<g class="llg${i}">
  <rect x="${lx}" y="${y - 11}" width="14" height="14" rx="3.5" fill="${l.fill}"/>
  <text x="${lx + 24}" y="${y + 1}" font-size="13.5" font-weight="700" class="t-main">${esc(l.name)}</text>
  <text x="${W - 36}" y="${y + 1}" text-anchor="end" font-size="13.5" font-weight="700" class="t-sec">${l.base}%</text>
  <line x1="${lx}" y1="${y + 12}" x2="${W - 36}" y2="${y + 12}" stroke="${theme.border}" stroke-width="1" opacity="0.6"/>
</g>`;
    })
    .join('\n');

  const extraCSS =
    popBucketsCSS('lsq', BUCKETS, DUR, { buildStart: 2, buildSpan: 22, clearStart: 87, clearSpan: 6 }) +
    fadeBucketsCSS('llg', Math.max(1, langs.length), DUR, { buildStart: 6, buildSpan: 16, clearStart: 87, clearSpan: 4 });

  const body = `
<text x="32" y="40" font-size="13" font-weight="700" class="t-sec">${esc(heading)}</text>
${badge.svg}
${cornerMotif(W - 68, 32, theme)}
<line x1="32" y1="56" x2="${W - 32}" y2="56" stroke="${theme.border}" stroke-width="1"/>
${gridSvg}
${legendSvg}
<text x="${gx}" y="${H - 18}" font-size="10.5" class="t-sec">1 square = 1%</text>
`;

  return cardShell({
    width: W,
    height: H,
    title: 'Top Languages',
    theme,
    extraCSS,
    body,
    fontCSS,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// CARD 6: Streak (full width 1280, full year graph + longest streak wave)
// ─────────────────────────────────────────────────────────────────────────────

async function renderStreakCard(config, data, mode, activeTheme) {
  const theme = activeTheme[mode];
  const W = 1280;
  const H = 312;
  const DUR = 14;

  const days = data.calendar?.days || [];
  const streak = computeStreaks(days);
  const badge = sampleBadge(W - 182, 26, theme, Boolean(data.isSample));

  const heading = '// streak';
  const yearRange = `${fmtYearDate(streak.firstDate)} – ${fmtYearDate(streak.lastDate)}`;
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // Group into columns (weeks starting Sunday)
  const weeks = [];
  let curWeek = new Array(7).fill(null);
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  for (const d of sorted) {
    const wd = new Date(d.date + 'T00:00:00Z').getUTCDay();
    if (wd === 0 && curWeek.some(Boolean)) {
      weeks.push(curWeek);
      curWeek = new Array(7).fill(null);
    }
    curWeek[wd] = d;
  }
  if (curWeek.some(Boolean)) weeks.push(curWeek);

  const gX = 56;
  const gY = 104;
  const sq = 13;
  const gap = 3;
  const maxWeeks = weeks.length;

  // Month labels
  const monthLabels = [];
  let lastMonth = -1;
  for (let wi = 0; wi < weeks.length; wi++) {
    const firstDay = weeks[wi].find(Boolean);
    if (!firstDay) continue;
    const m = new Date(firstDay.date + 'T00:00:00Z').getUTCMonth();
    if (m !== lastMonth) {
      if (wi === 0 || wi > 1) {
        monthLabels.push({ x: gX + wi * (sq + gap), label: monthNames[m] });
      }
      lastMonth = m;
    }
  }

  // Order longest-streak dates chronologically for sequential lighting up
  const longestOrdered = [...streak.longest.dates].sort();
  const longestIndexMap = new Map(longestOrdered.map((dt, idx) => [dt, idx]));

  const squaresSvg = [];
  const streakOverlaySvg = [];
  const GRID_BUCKETS = 22;
  const STREAK_BUCKETS = Math.min(24, Math.max(1, longestOrdered.length));

  for (let wi = 0; wi < weeks.length; wi++) {
    for (let di = 0; di < 7; di++) {
      const d = weeks[wi][di];
      if (!d) continue;
      const x = gX + wi * (sq + gap);
      const y = gY + di * (sq + gap);
      const fill = theme.squares[Math.min(4, Math.max(0, d.level || 0))];
      const gb = Math.min(GRID_BUCKETS - 1, Math.floor((wi / Math.max(1, maxWeeks - 1)) * GRID_BUCKETS));
      squaresSvg.push(
        `<rect class="b-box kgr${gb}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="2.8" fill="${fill}"/>`
      );

      if (longestIndexMap.has(d.date)) {
        const si = longestIndexMap.get(d.date);
        const sb = Math.min(
          STREAK_BUCKETS - 1,
          Math.floor((si / Math.max(1, longestOrdered.length - 1)) * STREAK_BUCKETS)
        );
        const glowColor = mode === 'dark' ? (theme.portrait?.[6] || theme.squares[4]) : theme.squares[4];
        const ringColor = mode === 'dark' ? '#FFFFFF' : theme.text;
        streakOverlaySvg.push(
          `<rect class="b-box kst${sb}" x="${x - 0.5}" y="${y - 0.5}" width="${sq + 1}" height="${sq + 1}" rx="3" fill="${glowColor}" stroke="${ringColor}" stroke-width="1.2"/>`
        );
      }
    }
  }

  // Right stats column
  const rx = 936;
  const rw = W - rx - 36;
  const curDates = streak.current.count > 0 ? `${fmtShortDate(streak.current.start)} – ${fmtShortDate(streak.current.end)}` : 'No active streak';
  const lngDates = streak.longest.count > 0 ? `${fmtShortDate(streak.longest.start)} – ${fmtShortDate(streak.longest.end)}` : '—';

  const allText = [
    heading,
    yearRange,
    badge.text,
    'TOTAL CONTRIBUTIONS',
    'CURRENT STREAK',
    'LONGEST STREAK',
    'Less',
    'More',
    'M',
    'W',
    'F',
    'days',
    formatNum(streak.total),
    formatNum(streak.current.count),
    formatNum(streak.longest.count),
    curDates,
    lngDates,
    ...monthNames,
  ].join(' ');
  const fontCSS = await buildFontFaceCSS(allText);

  // Keyframes: phase 1 (2%..20%) grid builds; phase 2 (24%..42%) longest streak lights up day-by-day!
  const kf = [];
  for (let i = 0; i < GRID_BUCKETS; i++) {
    const t = GRID_BUCKETS > 1 ? i / (GRID_BUCKETS - 1) : 0;
    const s = +(1.5 + t * 14).toFixed(2);
    const e = +(s + 4).toFixed(2);
    const cs = +(89 + t * 5).toFixed(2);
    const ce = +(Math.min(99, cs + 4)).toFixed(2);
    kf.push(
      `@keyframes kgr${i}{0%,${s}%{opacity:0;transform:scale(0.3)}${e}%,${cs}%{opacity:1;transform:scale(1)}${ce}%,100%{opacity:0;transform:scale(0.3)}}.kgr${i}{animation:kgr${i} ${DUR}s ease-out infinite}`
    );
  }
  for (let i = 0; i < STREAK_BUCKETS; i++) {
    const t = STREAK_BUCKETS > 1 ? i / (STREAK_BUCKETS - 1) : 0;
    const s = +(22 + t * 18).toFixed(2);
    const p = +(s + 2.2).toFixed(2);
    const e = +(s + 4.2).toFixed(2);
    const cs = +(86 + t * 5).toFixed(2);
    const ce = +(Math.min(99, cs + 4)).toFixed(2);
    kf.push(
      `@keyframes kst${i}{0%,${s}%{opacity:0;transform:scale(0.6)}${p}%{opacity:1;transform:scale(1.22)}${e}%,${cs}%{opacity:1;transform:scale(1)}${ce}%,100%{opacity:0;transform:scale(0.6)}}.kst${i}{animation:kst${i} ${DUR}s ease-in-out infinite}`
    );
  }
  const extraCSS =
    `@media (prefers-reduced-motion: no-preference){${kf.join('')}}` +
    fadeBucketsCSS('kpn', 3, DUR, { buildStart: 12, buildSpan: 14, clearStart: 88, clearSpan: 4 });

  const body = `
<text x="36" y="40" font-size="13" font-weight="700" class="t-sec">${esc(heading)}</text>
<text x="120" y="40" font-size="12" class="t-sec">· ${esc(yearRange)}</text>
${badge.svg}
${cornerMotif(W - 72, 32, theme)}
<line x1="36" y1="56" x2="${W - 36}" y2="56" stroke="${theme.border}" stroke-width="1"/>

${monthLabels.map((m) => `<text x="${m.x}" y="${gY - 11}" font-size="10.5" class="t-sec">${m.label}</text>`).join('')}
<text x="36" y="${gY + 1 * (sq + gap) + 10}" font-size="10" class="t-sec">M</text>
<text x="36" y="${gY + 3 * (sq + gap) + 10}" font-size="10" class="t-sec">W</text>
<text x="36" y="${gY + 5 * (sq + gap) + 10}" font-size="10" class="t-sec">F</text>

<g>${squaresSvg.join('')}</g>
<g>${streakOverlaySvg.join('')}</g>

<g transform="translate(${gX}, ${gY + 7 * (sq + gap) + 22})">
  <text x="0" y="10" font-size="10.5" class="t-sec">Less</text>
  ${theme.squares
    .map(
      (c, i) =>
        `<rect x="${34 + i * 16}" y="0" width="12" height="12" rx="2.5" fill="${c}"/>`
    )
    .join('')}
  <text x="120" y="10" font-size="10.5" class="t-sec">More</text>
  <rect x="172" y="0" width="12" height="12" rx="2.5" fill="${mode === 'dark' ? (theme.portrait?.[6] || theme.squares[4]) : theme.squares[4]}" stroke="${mode === 'dark' ? '#FFFFFF' : theme.text}" stroke-width="1.2"/>
  <text x="191" y="10" font-size="10.5" class="t-sec">Longest streak</text>
</g>

<line x1="${rx - 22}" y1="76" x2="${rx - 22}" y2="${H - 28}" stroke="${theme.border}" stroke-width="1"/>

<g class="kpn0">
  <text x="${rx}" y="98" font-size="10.5" font-weight="700" class="t-sec" letter-spacing="0.6">TOTAL CONTRIBUTIONS</text>
  <text x="${rx}" y="132" font-size="30" font-weight="700" class="t-main">${formatNum(streak.total)}</text>
  <text x="${rx}" y="150" font-size="11" class="t-sec">${esc(yearRange)}</text>
</g>

<line x1="${rx}" y1="164" x2="${rx + rw}" y2="164" stroke="${theme.border}" stroke-width="1"/>

<g class="kpn1">
  <text x="${rx}" y="186" font-size="10.5" font-weight="700" class="t-sec" letter-spacing="0.6">CURRENT STREAK</text>
  <text x="${rx}" y="216" font-size="24" font-weight="700" class="t-main">${formatNum(streak.current.count)} <tspan font-size="13" font-weight="400" class="t-sec">days</tspan></text>
  <text x="${rx}" y="233" font-size="11" class="t-sec">${esc(curDates)}</text>
</g>

<line x1="${rx}" y1="244" x2="${rx + rw}" y2="244" stroke="${theme.border}" stroke-width="1"/>

<g class="kpn2">
  <rect x="${rx}" y="256" width="8" height="8" rx="2" fill="${theme.squares[3]}"/>
  <text x="${rx + 14}" y="264" font-size="10.5" font-weight="700" class="t-acc" letter-spacing="0.6">LONGEST STREAK</text>
  <text x="${rx}" y="290" font-size="24" font-weight="700" class="t-acc-hi">${formatNum(streak.longest.count)} <tspan font-size="13" font-weight="400" class="t-sec">days</tspan></text>
  <text x="${rx + rw}" y="290" text-anchor="end" font-size="11" class="t-sec">${esc(lngDates)}</text>
</g>
`;

  return cardShell({
    width: W,
    height: H,
    title: 'Contribution Streak',
    theme,
    extraCSS,
    body,
    fontCSS,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// CARD 7: Projects (heading card + 4 half-width clickable cards)
// ─────────────────────────────────────────────────────────────────────────────

async function renderProjectsHeadingCard(config, mode, activeTheme) {
  const theme = activeTheme[mode];
  const W = 1280;
  const H = 68;
  const DUR = 10;

  const heading = '// projects';
  const count = `${(config.projects || []).length} featured repositories`;
  const fontCSS = await buildFontFaceCSS(`${heading} ${count}`);

  const barCount = 12;
  const bars = Array.from({ length: barCount }, (_, i) => {
    const fill = theme.squares[i < 3 ? 0 : i < 6 ? 1 : i < 9 ? 2 : i < 11 ? 3 : 4];
    return `<rect class="b-box phb${i}" x="${W - 36 - (barCount - i) * 14}" y="29" width="10" height="10" rx="2.5" fill="${fill}"/>`;
  }).join('');

  const extraCSS = popBucketsCSS('phb', barCount, DUR, {
    buildStart: 2,
    buildSpan: 14,
    clearStart: 88,
    clearSpan: 5,
  });

  const body = `
<text x="36" y="39" font-size="14" font-weight="700" class="t-main">${esc(heading)}</text>
<text x="150" y="39" font-size="12.5" class="t-sec">· ${esc(count)}</text>
${bars}
`;

  return cardShell({
    width: W,
    height: H,
    title: 'Projects Heading',
    theme,
    extraCSS,
    body,
    fontCSS,
  });
}

async function renderProjectCard(project, index, config, mode, activeTheme) {
  const theme = activeTheme[mode];
  const W = 630;
  const H = 204;
  const DUR = 12;

  const descLines = wrapText(project.description, 52, 3);
  const tags = (project.tags || []).slice(0, 3);
  const allText = [project.name, ...descLines, project.language, ...tags].join(' ');
  const fontCSS = await buildFontFaceCSS(allText);

  // Subtle decorative pixel corner cluster
  const decCoords = [
    [0, 0, 1],
    [1, 0, 2],
    [2, 0, 3],
    [1, 1, 1],
    [2, 1, 2],
    [2, 2, 4],
  ];
  const decSvg = decCoords
    .map(
      ([cx, cy, lvl], i) =>
        `<rect class="b-box pcd${i}" x="${W - 60 + cx * 11}" y="${16 + cy * 11}" width="8" height="8" rx="2" fill="${theme.squares[lvl]}" opacity="0.65"/>`
    )
    .join('');

  // Tag pills
  let tagX = W - 28;
  const tagSvgs = [];
  for (let i = tags.length - 1; i >= 0; i--) {
    const label = tags[i];
    const pw = Math.max(46, Math.round(label.length * 7.6 + 18));
    tagX -= pw;
    tagSvgs.push(
      `<g class="pct${i}">` +
        `<rect x="${tagX}" y="${H - 44}" width="${pw}" height="24" rx="5" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>` +
        `<text x="${tagX + pw / 2}" y="${H - 28}" text-anchor="middle" font-size="11" font-weight="700" class="t-sec">${esc(label)}</text>` +
        `</g>`
    );
    tagX -= 8;
  }

  const staggerBase = 2 + index * 2;
  const extraCSS =
    popBucketsCSS('pcd', decCoords.length, DUR, {
      buildStart: staggerBase,
      buildSpan: 12,
      clearStart: 88,
      clearSpan: 5,
    }) +
    fadeBucketsCSS('pct', Math.max(3, tags.length), DUR, {
      buildStart: staggerBase + 3,
      buildSpan: 10,
      clearStart: 88,
      clearSpan: 4,
    });

  const body = `
${decSvg}
<g class="pct0">
  <rect x="28" y="28" width="12" height="12" rx="3" fill="${theme.squares[3]}"/>
  <rect x="31.5" y="31.5" width="5" height="5" rx="1" fill="${theme.card}"/>
  <text x="50" y="39" font-size="19" font-weight="700" class="t-main">${esc(project.name)}</text>
</g>

<g class="pct1">
  ${descLines
    .map(
      (ln, li) =>
        `<text x="28" y="${78 + li * 23}" font-size="13.5" class="t-sec">${esc(ln)}</text>`
    )
    .join('')}
</g>

<line x1="28" y1="${H - 58}" x2="${W - 28}" y2="${H - 58}" stroke="${theme.border}" stroke-width="1"/>

<g class="pct2">
  <rect x="28" y="${H - 38}" width="11" height="11" rx="2.8" fill="${esc(project.languageColor || theme.squares[3])}"/>
  <text x="46" y="${H - 28}" font-size="12.5" font-weight="700" class="t-main">${esc(project.language || '')}</text>
</g>
${tagSvgs.join('')}
`;

  return cardShell({
    width: W,
    height: H,
    title: `Project: ${project.name}`,
    theme,
    extraCSS,
    body,
    fontCSS,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// CARD 8: Link Buttons (4 buttons, wrapped in <a> at 23% width)
// ─────────────────────────────────────────────────────────────────────────────

async function renderLinkCard(link, index, config, mode, activeTheme) {
  const theme = activeTheme[mode];
  const W = 305;
  const H = 96;
  const DUR = 10;

  const allText = `${link.label} ${link.handle || ''}`;
  const fontCSS = await buildFontFaceCSS(allText);

  const dots = [0, 1, 2].map(
    (i) =>
      `<rect class="b-box lkd${i}" x="${W - 28 - (2 - i) * 7}" y="18" width="5" height="5" rx="1.2" fill="${theme.squares[i + 2]}"/>`
  );

  const stagger = 2 + index * 2.5;
  const extraCSS =
    popBucketsCSS('lkd', 3, DUR, {
      buildStart: stagger,
      buildSpan: 10,
      clearStart: 88,
      clearSpan: 4,
    }) +
    fadeBucketsCSS('lkt', 2, DUR, {
      buildStart: stagger,
      buildSpan: 10,
      clearStart: 88,
      clearSpan: 4,
    });

  const body = `
<g class="lkt0">
  <rect x="20" y="21" width="54" height="54" rx="10" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>
  <g transform="translate(34, 35)">
    ${renderIcon(link.icon, 26, theme.text)}
  </g>
</g>
<g class="lkt1">
  <text x="88" y="45" font-size="16" font-weight="700" class="t-main">${esc(link.label)}</text>
  <text x="88" y="65" font-size="11.5" class="t-sec">${esc((link.handle || '').slice(0, 22))}</text>
</g>
${dots.join('')}
`;

  return cardShell({
    width: W,
    height: H,
    title: `Link: ${link.label}`,
    theme,
    extraCSS,
    body,
    fontCSS,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// CARD 9: Footer ("git push origin main", bar of squares, "Everything up-to-date")
// ─────────────────────────────────────────────────────────────────────────────

async function renderFooterCard(config, mode, activeTheme) {
  const theme = activeTheme[mode];
  const W = 1280;
  const H = 88;
  const DUR = 11;

  const cmd = 'git push origin main';
  const done = 'Everything up-to-date';
  const fontCSS = await buildFontFaceCSS(`$ ${cmd} ${done}`);

  const BAR_COUNT = 26;
  const barX = 330;
  const barSq = 18;
  const barGap = 6;

  const barRects = Array.from({ length: BAR_COUNT }, (_, i) => {
    const x = barX + i * (barSq + barGap);
    const level = Math.min(4, Math.max(1, 1 + Math.floor((i / (BAR_COUNT - 1)) * 3.6)));
    return (
      `<rect x="${x}" y="35" width="${barSq}" height="${barSq}" rx="4" fill="${theme.squares[0]}"/>` +
      `<rect class="b-box fbar${i}" x="${x}" y="35" width="${barSq}" height="${barSq}" rx="4" fill="${theme.squares[level]}"/>`
    );
  }).join('');

  const kf = [];
  for (let i = 0; i < BAR_COUNT; i++) {
    const t = i / (BAR_COUNT - 1);
    const s = +(4 + t * 22).toFixed(2);
    const p = +(s + 2.5).toFixed(2);
    const e = +(s + 4.5).toFixed(2);
    const cs = +(88 + t * 4).toFixed(2);
    const ce = +(Math.min(99, cs + 4)).toFixed(2);
    kf.push(
      `@keyframes fbar${i}{` +
        `0%,${s}%{opacity:0;transform:scale(0.3)}` +
        `${p}%{opacity:1;transform:scale(1.18)}` +
        `${e}%,${cs}%{opacity:1;transform:scale(1)}` +
        `${ce}%,100%{opacity:0;transform:scale(0.3)}` +
        `}.fbar${i}{animation:fbar${i} ${DUR}s ease-in-out infinite}`
    );
  }
  const extraCSS =
    `@media (prefers-reduced-motion: no-preference){${kf.join('')}}` +
    fadeBucketsCSS('fok', 1, DUR, { buildStart: 27, buildSpan: 2, clearStart: 88, clearSpan: 4 });

  const body = `
<text x="36" y="49" font-size="14.5" font-weight="700" class="t-acc">$</text>
<text x="54" y="49" font-size="14.5" font-weight="700" class="t-main">${esc(cmd)}</text>
<g>${barRects}</g>
<g class="fok0">
  <rect x="${W - 246}" y="38" width="12" height="12" rx="3" fill="${theme.squares[3]}"/>
  <text x="${W - 226}" y="49" font-size="14" font-weight="700" class="t-acc-hi">${esc(done)}</text>
</g>
`;

  return cardShell({
    width: W,
    height: H,
    title: 'git push origin main — Everything up-to-date',
    theme,
    extraCSS,
    body,
    fontCSS,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// README.md Generator (<picture> dark/light switching, exact layout widths)
// ─────────────────────────────────────────────────────────────────────────────

function pictureTag(baseName, alt, width) {
  return (
    `<picture>` +
    `<source media="(prefers-color-scheme: dark)" srcset="profile/cards/${baseName}-dark.svg">` +
    `<source media="(prefers-color-scheme: light)" srcset="profile/cards/${baseName}-light.svg">` +
    `<img alt="${esc(alt)}" src="profile/cards/${baseName}-light.svg" width="${width}">` +
    `</picture>`
  );
}

function buildReadme(config) {
  const projects = (config.projects || []).slice(0, 4);
  const links = (config.links || []).slice(0, 4);

  const lines = [
    `<p align="center">`,
    `  ${pictureTag('header', `${config.fullName || config.name} — ${config.role}`, '100%')}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${pictureTag('about', `About ${config.fullName || config.name} git log`, '100%')}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${pictureTag('stack', 'Tech stack', '100%')}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${pictureTag('stats', 'GitHub stats', '49%')}`,
    `  ${pictureTag('languages', 'Top languages', '49%')}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${pictureTag('streak', 'Contribution streak calendar', '100%')}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${pictureTag('projects-heading', 'Featured projects heading', '100%')}`,
    `</p>`,
    ``,
  ];

  // Projects in pairs at 49%
  for (let i = 0; i < projects.length; i += 2) {
    lines.push(`<p align="center">`);
    const p1 = projects[i];
    lines.push(
      `  <a href="${esc(p1.url)}">${pictureTag(`project-${i + 1}`, `${p1.name}: ${p1.description}`, '49%')}</a>`
    );
    if (projects[i + 1]) {
      const p2 = projects[i + 1];
      lines.push(
        `  <a href="${esc(p2.url)}">${pictureTag(`project-${i + 2}`, `${p2.name}: ${p2.description}`, '49%')}</a>`
      );
    }
    lines.push(`</p>`, ``);
  }

  // Links row at 23% each
  lines.push(`<p align="center">`);
  for (let i = 0; i < links.length; i++) {
    const l = links[i];
    lines.push(
      `  <a href="${esc(l.url)}">${pictureTag(`link-${i + 1}`, `${l.label} (${l.handle || ''})`, '23%')}</a>`
    );
  }
  lines.push(`</p>`, ``);

  lines.push(`<p align="center">`);
  lines.push(`  ${pictureTag('footer', 'git push origin main — Everything up-to-date', '100%')}`);
  lines.push(`</p>`);
  lines.push(``);

  return lines.join('\n');
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function loadData(username) {
  try {
    const raw = await fs.readFile(DATA_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed?.stats && parsed?.calendar?.days) {
      return { ...parsed, isSample: false };
    }
  } catch {
    // Fall through to sample data
  }
  return buildSampleData(username);
}

async function main() {
  const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  const data = await loadData(config.username);
  console.log(
    data.isSample
      ? 'No profile/data/github.json found — rendering Stats, Languages & Streak with labeled Sample data.'
      : `Loaded fetched GitHub data from ${path.relative(ROOT, DATA_PATH)} (${data.fetchedAt}).`
  );

  const portraitCells = config.photo ? await buildPortraitGrid(config.photo, config.photoCrop) : null;
  if (portraitCells) {
    const fg = portraitCells.filter((c) => c.shade >= 0).length;
    console.log(`Processed photo (${config.photo}) -> 40x40 grid (${fg} foreground squares, ${1600 - fg} empty).`);
  } else {
    console.log('No photo found — using fallback pixel emblem in Header.');
  }

  await fs.mkdir(CARDS_DIR, { recursive: true });

  const { name: themeName, palette: activeTheme } = resolveTheme(config);
  console.log(`Active theme: ${themeName} (${activeTheme.label || themeName})`);

  const jobs = [];
  for (const mode of ['light', 'dark']) {
    jobs.push([`header-${mode}.svg`, () => renderHeaderCard(config, data, mode, portraitCells, activeTheme)]);
    jobs.push([`about-${mode}.svg`, () => renderAboutCard(config, mode, activeTheme)]);
    jobs.push([`stack-${mode}.svg`, () => renderStackCard(config, mode, activeTheme)]);
    jobs.push([`stats-${mode}.svg`, () => renderStatsCard(config, data, mode, activeTheme)]);
    jobs.push([`languages-${mode}.svg`, () => renderLanguagesCard(config, data, mode, activeTheme)]);
    jobs.push([`streak-${mode}.svg`, () => renderStreakCard(config, data, mode, activeTheme)]);
    jobs.push([`projects-heading-${mode}.svg`, () => renderProjectsHeadingCard(config, mode, activeTheme)]);

    (config.projects || []).slice(0, 4).forEach((proj, idx) => {
      jobs.push([`project-${idx + 1}-${mode}.svg`, () => renderProjectCard(proj, idx, config, mode, activeTheme)]);
    });

    (config.links || []).slice(0, 4).forEach((lnk, idx) => {
      jobs.push([`link-${idx + 1}-${mode}.svg`, () => renderLinkCard(lnk, idx, config, mode, activeTheme)]);
    });

    jobs.push([`footer-${mode}.svg`, () => renderFooterCard(config, mode, activeTheme)]);
  }

  let totalBytes = 0;
  for (const [filename, fn] of jobs) {
    const svg = await fn();
    const outPath = path.join(CARDS_DIR, filename);
    await fs.writeFile(outPath, svg, 'utf8');
    totalBytes += Buffer.byteLength(svg, 'utf8');
  }

  const readme = buildReadme(config);
  await fs.writeFile(README_PATH, readme, 'utf8');

  console.log(
    `Rendered ${jobs.length} SVGs (${(totalBytes / 1024).toFixed(1)} KB total) into profile/cards/ and wrote README.md.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
