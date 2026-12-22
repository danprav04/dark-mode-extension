/**
 * Color parsing, alpha compositing, WCAG relative luminance, and gradient helpers.
 * Dual-mode: works in Chrome content scripts, service workers, extension pages, and Node.js.
 */
(function initAutoDarkColor(root) {
  'use strict';

  const NAMED_COLORS = {
    transparent: { r: 0, g: 0, b: 0, a: 0 },
    black: { r: 0, g: 0, b: 0, a: 1 },
    white: { r: 255, g: 255, b: 255, a: 1 },
    gray: { r: 128, g: 128, b: 128, a: 1 },
    grey: { r: 128, g: 128, b: 128, a: 1 },
    silver: { r: 192, g: 192, b: 192, a: 1 },
    whitesmoke: { r: 245, g: 245, b: 245, a: 1 },
    ivory: { r: 255, g: 255, b: 240, a: 1 },
    snow: { r: 255, g: 250, b: 250, a: 1 },
    red: { r: 255, g: 0, b: 0, a: 1 },
    green: { r: 0, g: 128, b: 0, a: 1 },
    blue: { r: 0, g: 0, b: 255, a: 1 },
  };

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function parseAlpha(token) {
    if (!token) return 1;
    const trimmed = token.trim();
    if (trimmed.endsWith('%')) {
      const pct = parseFloat(trimmed);
      return Number.isFinite(pct) ? clamp(pct / 100, 0, 1) : 1;
    }
    const num = parseFloat(trimmed);
    return Number.isFinite(num) ? clamp(num, 0, 1) : 1;
  }

  function parseRgbChannel(token) {
    const trimmed = token.trim();
    if (trimmed.endsWith('%')) {
      const pct = parseFloat(trimmed);
      return Number.isFinite(pct) ? clamp((pct / 100) * 255, 0, 255) : NaN;
    }
    const num = parseFloat(trimmed);
    return Number.isFinite(num) ? clamp(num, 0, 255) : NaN;
  }

  function parseAngleToDegrees(token) {
    const trimmed = token.trim().toLowerCase();
    const num = parseFloat(trimmed);
    if (!Number.isFinite(num)) return NaN;
    if (trimmed.endsWith('rad')) return num * (180 / Math.PI);
    if (trimmed.endsWith('turn')) return num * 360;
    if (trimmed.endsWith('grad')) return num * 0.9;
    return num;
  }

  function splitArgs(raw) {
    // Support both comma-separated and CSS Color 4 space/slash syntax.
    const slashSplit = raw.split('/');
    const mainPart = slashSplit[0].trim();
    const alphaPart = slashSplit.length > 1 ? slashSplit[1].trim() : null;
    const components = mainPart.includes(',')
      ? mainPart.split(',').map((s) => s.trim()).filter(Boolean)
      : mainPart.split(/\s+/).filter(Boolean);
    return { components, alphaPart };
  }

  function parseHex(str) {
    const hex = str.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
      return { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      return { r, g, b, a };
    }
    return null;
  }

  function hslToRgb(hDeg, s, l) {
    const h = ((hDeg % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let rp = 0;
    let gp = 0;
    let bp = 0;
    if (h < 60) [rp, gp, bp] = [c, x, 0];
    else if (h < 120) [rp, gp, bp] = [x, c, 0];
    else if (h < 180) [rp, gp, bp] = [0, c, x];
    else if (h < 240) [rp, gp, bp] = [0, x, c];
    else if (h < 300) [rp, gp, bp] = [x, 0, c];
    else [rp, gp, bp] = [c, 0, x];
    return {
      r: (rp + m) * 255,
      g: (gp + m) * 255,
      b: (bp + m) * 255,
    };
  }

  function linearToSrgb(val) {
    const c = clamp(val, 0, 1);
    return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  }

  function srgbToLinear(byteVal) {
    const c = clamp(byteVal / 255, 0, 1);
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  /** Converts OKLab (L in 0..1, a/b approx -0.4..0.4) to sRGB 0..255. */
  function oklabToRgb(L, a, b) {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;

    const lr = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

    return {
      r: linearToSrgb(lr) * 255,
      g: linearToSrgb(lg) * 255,
      b: linearToSrgb(lb) * 255,
    };
  }

  function parseUnitOrPercent(token, percentScale) {
    const trimmed = token.trim();
    if (trimmed.endsWith('%')) {
      const pct = parseFloat(trimmed);
      return Number.isFinite(pct) ? (pct / 100) * percentScale : NaN;
    }
    const num = parseFloat(trimmed);
    return Number.isFinite(num) ? num : NaN;
  }

  function parseColor(input) {
    if (!input || typeof input !== 'string') return null;
    const raw = input.trim().toLowerCase();
    if (!raw) return null;

    if (NAMED_COLORS[raw]) {
      return { ...NAMED_COLORS[raw] };
    }

    if (raw.startsWith('#')) {
      return parseHex(raw);
    }

    const match = raw.match(/^([a-z]+)\(([^()]+)\)$/);
    if (!match) return null;
    const fn = match[1];
    const body = match[2];

    if (fn === 'rgb' || fn === 'rgba') {
      const { components, alphaPart } = splitArgs(body);
      if (components.length < 3) return null;
      const r = parseRgbChannel(components[0]);
      const g = parseRgbChannel(components[1]);
      const b = parseRgbChannel(components[2]);
      if (![r, g, b].every(Number.isFinite)) return null;
      const a = alphaPart !== null
        ? parseAlpha(alphaPart)
        : (components.length >= 4 ? parseAlpha(components[3]) : 1);
      return { r, g, b, a };
    }

    if (fn === 'hsl' || fn === 'hsla') {
      const { components, alphaPart } = splitArgs(body);
      if (components.length < 3) return null;
      const h = parseAngleToDegrees(components[0]);
      const s = clamp(parseFloat(components[1]) / 100, 0, 1);
      const l = clamp(parseFloat(components[2]) / 100, 0, 1);
      if (![h, s, l].every(Number.isFinite)) return null;
      const a = alphaPart !== null
        ? parseAlpha(alphaPart)
        : (components.length >= 4 ? parseAlpha(components[3]) : 1);
      return { ...hslToRgb(h, s, l), a };
    }

    if (fn === 'color') {
      const { components, alphaPart } = splitArgs(body);
      if (components.length < 4) return null;
      const space = components[0];
      if (space !== 'srgb' && space !== 'display-p3') return null;
      const r = clamp(parseUnitOrPercent(components[1], 1), 0, 1) * 255;
      const g = clamp(parseUnitOrPercent(components[2], 1), 0, 1) * 255;
      const b = clamp(parseUnitOrPercent(components[3], 1), 0, 1) * 255;
      if (![r, g, b].every(Number.isFinite)) return null;
      const a = alphaPart !== null ? parseAlpha(alphaPart) : 1;
      return { r, g, b, a };
    }

    if (fn === 'oklab') {
      const { components, alphaPart } = splitArgs(body);
      if (components.length < 3) return null;
      const L = clamp(parseUnitOrPercent(components[0], 1), 0, 1);
      const aCh = parseUnitOrPercent(components[1], 0.4);
      const bCh = parseUnitOrPercent(components[2], 0.4);
      if (![L, aCh, bCh].every(Number.isFinite)) return null;
      const a = alphaPart !== null ? parseAlpha(alphaPart) : 1;
      return { ...oklabToRgb(L, aCh, bCh), a };
    }

    if (fn === 'oklch') {
      const { components, alphaPart } = splitArgs(body);
      if (components.length < 3) return null;
      const L = clamp(parseUnitOrPercent(components[0], 1), 0, 1);
      const C = Math.max(0, parseUnitOrPercent(components[1], 0.4));
      const hDeg = components[2] === 'none' ? 0 : parseAngleToDegrees(components[2]);
      if (![L, C, hDeg].every(Number.isFinite)) return null;
      const hRad = (hDeg * Math.PI) / 180;
      const a = alphaPart !== null ? parseAlpha(alphaPart) : 1;
      return { ...oklabToRgb(L, C * Math.cos(hRad), C * Math.sin(hRad)), a };
    }

    return null;
  }

  /** Porter-Duff source-over composite: places fg over bg. */
  function composite(fg, bg) {
    if (!fg) return bg ? { ...bg } : { r: 255, g: 255, b: 255, a: 1 };
    if (!bg) return { ...fg };
    const fa = clamp(fg.a ?? 1, 0, 1);
    const ba = clamp(bg.a ?? 1, 0, 1);
    const outA = fa + ba * (1 - fa);
    if (outA <= 0) return { r: 0, g: 0, b: 0, a: 0 };
    return {
      r: (fg.r * fa + bg.r * ba * (1 - fa)) / outA,
      g: (fg.g * fa + bg.g * ba * (1 - fa)) / outA,
      b: (fg.b * fa + bg.b * ba * (1 - fa)) / outA,
      a: outA,
    };
  }

  /** WCAG 2.x relative luminance in [0, 1]. */
  function luminance(color) {
    if (!color) return 1;
    const r = srgbToLinear(color.r);
    const g = srgbToLinear(color.g);
    const b = srgbToLinear(color.b);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function isDark(color, threshold = 0.28) {
    return luminance(color) < threshold;
  }

  function rgbToHex(color) {
    if (!color) return '#ffffff';
    const toHex = (n) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
    return `#${toHex(color.r)}${toHex(color.g)}${toHex(color.b)}`;
  }

  const GRADIENT_COLOR_RE =
    /(?:rgba?|hsla?|oklch|oklab|color)\([^()]+\)|#[0-9a-f]{3,8}\b/gi;

  /** Extracts non-transparent color stops from CSS gradient background-image strings. */
  function extractGradientColors(bgImage) {
    if (!bgImage || typeof bgImage !== 'string' || !bgImage.includes('gradient(')) {
      return [];
    }
    const matches = bgImage.match(GRADIENT_COLOR_RE) || [];
    const colors = [];
    for (const token of matches) {
      const parsed = parseColor(token);
      if (parsed && parsed.a > 0.05) {
        colors.push(parsed);
      }
    }
    return colors;
  }

  function averageColors(colors) {
    if (!colors || colors.length === 0) return null;
    let totalW = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (const c of colors) {
      const w = clamp(c.a ?? 1, 0, 1);
      if (w <= 0) continue;
      r += c.r * w;
      g += c.g * w;
      b += c.b * w;
      a += w;
      totalW += w;
    }
    if (totalW <= 0) return null;
    return {
      r: r / totalW,
      g: g / totalW,
      b: b / totalW,
      a: clamp(a / colors.length, 0, 1),
    };
  }

  function median(values) {
    if (!values || values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid];
  }

  const api = {
    parseColor,
    composite,
    luminance,
    isDark,
    rgbToHex,
    extractGradientColors,
    averageColors,
    median,
  };

  root.AutoDarkColor = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
