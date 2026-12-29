/**
 * Color parsing, alpha compositing, WCAG relative luminance, and gradient helpers.
 * Supports hex, rgb/rgba, hsl/hsla, hwb, color(srgb|srgb-linear|display-p3), oklab, and oklch.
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
    darkgray: { r: 169, g: 169, b: 169, a: 1 },
    darkgrey: { r: 169, g: 169, b: 169, a: 1 },
    lightgray: { r: 211, g: 211, b: 211, a: 1 },
    lightgrey: { r: 211, g: 211, b: 211, a: 1 },
    dimgray: { r: 105, g: 105, b: 105, a: 1 },
    dimgrey: { r: 105, g: 105, b: 105, a: 1 },
    silver: { r: 192, g: 192, b: 192, a: 1 },
    whitesmoke: { r: 245, g: 245, b: 245, a: 1 },
    ivory: { r: 255, g: 255, b: 240, a: 1 },
    snow: { r: 255, g: 250, b: 250, a: 1 },
    ghostwhite: { r: 248, g: 248, b: 255, a: 1 },
    aliceblue: { r: 240, g: 248, b: 255, a: 1 },
    beige: { r: 245, g: 245, b: 220, a: 1 },
    linen: { r: 250, g: 240, b: 230, a: 1 },
    cream: { r: 255, g: 253, b: 208, a: 1 },
    gainsboro: { r: 220, g: 220, b: 220, a: 1 },
    azure: { r: 240, g: 255, b: 255, a: 1 },
    mintcream: { r: 245, g: 255, b: 250, a: 1 },
    honeydew: { r: 240, g: 255, b: 240, a: 1 },
    lavender: { r: 230, g: 230, b: 250, a: 1 },
    lavenderblush: { r: 255, g: 240, b: 245, a: 1 },
    mistyrose: { r: 255, g: 228, b: 225, a: 1 },
    oldlace: { r: 253, g: 245, b: 230, a: 1 },
    seashell: { r: 255, g: 245, b: 238, a: 1 },
    floralwhite: { r: 255, g: 250, b: 240, a: 1 },
    cornsilk: { r: 255, g: 248, b: 220, a: 1 },
    antiquewhite: { r: 250, g: 235, b: 215, a: 1 },
    blanchedalmond: { r: 255, g: 235, b: 205, a: 1 },
    bisque: { r: 255, g: 228, b: 196, a: 1 },
    papayawhip: { r: 255, g: 239, b: 213, a: 1 },
    lemonchiffon: { r: 255, g: 250, b: 205, a: 1 },
    lightyellow: { r: 255, g: 255, b: 224, a: 1 },
    lightcyan: { r: 224, g: 255, b: 255, a: 1 },
    wheat: { r: 245, g: 222, b: 179, a: 1 },
    moccasin: { r: 255, g: 228, b: 181, a: 1 },
    navajowhite: { r: 255, g: 222, b: 173, a: 1 },
    navy: { r: 0, g: 0, b: 128, a: 1 },
    midnightblue: { r: 25, g: 25, b: 112, a: 1 },
    darkslategray: { r: 47, g: 79, b: 79, a: 1 },
    darkslategrey: { r: 47, g: 79, b: 79, a: 1 },
    charcoal: { r: 54, g: 69, b: 79, a: 1 },
    red: { r: 255, g: 0, b: 0, a: 1 },
    green: { r: 0, g: 128, b: 0, a: 1 },
    blue: { r: 0, g: 0, b: 255, a: 1 },
  };

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function parseAlpha(token) {
    if (!token || token === 'none') return token === 'none' ? 0 : 1;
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
    if (trimmed === 'none') return 0;
    if (trimmed.endsWith('%')) {
      const pct = parseFloat(trimmed);
      return Number.isFinite(pct) ? clamp((pct / 100) * 255, 0, 255) : NaN;
    }
    const num = parseFloat(trimmed);
    return Number.isFinite(num) ? clamp(num, 0, 255) : NaN;
  }

  function parseAngleToDegrees(token) {
    const trimmed = token.trim().toLowerCase();
    if (trimmed === 'none') return 0;
    const num = parseFloat(trimmed);
    if (!Number.isFinite(num)) return NaN;
    if (trimmed.endsWith('rad')) return num * (180 / Math.PI);
    if (trimmed.endsWith('turn')) return num * 360;
    if (trimmed.endsWith('grad')) return num * 0.9;
    return num;
  }

  function splitArgs(raw) {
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
    if (!/^[0-9a-f]+$/i.test(hex)) return null;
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

  function hwbToRgb(hDeg, w, b) {
    const total = w + b;
    if (total >= 1) {
      const gray = (w / total) * 255;
      return { r: gray, g: gray, b: gray };
    }
    const base = hslToRgb(hDeg, 1, 0.5);
    const scale = 1 - total;
    return {
      r: base.r * scale + w * 255,
      g: base.g * scale + w * 255,
      b: base.b * scale + w * 255,
    };
  }

  function linearToSrgb(val) {
    const c = clamp(val, 0, 1);
    return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  }

  function srgbChannelToLinear(cNorm) {
    const c = clamp(cNorm, 0, 1);
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function srgbToLinear(byteVal) {
    return srgbChannelToLinear(byteVal / 255);
  }

  /** Converts Display-P3 channels (0..1) into sRGB (0..255). */
  function displayP3ToRgb(rP3, gP3, bP3) {
    const lr = srgbChannelToLinear(rP3);
    const lg = srgbChannelToLinear(gP3);
    const lb = srgbChannelToLinear(bP3);
    // Display-P3 linear -> linear sRGB matrix (CSS Color 4)
    const sr = 1.2249401 * lr - 0.2249402 * lg;
    const sg = -0.0420569 * lr + 1.0420571 * lg;
    const sb = -0.0196376 * lr - 0.0786361 * lg + 1.0982735 * lb;
    return {
      r: linearToSrgb(sr) * 255,
      g: linearToSrgb(sg) * 255,
      b: linearToSrgb(sb) * 255,
    };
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
    if (trimmed === 'none') return 0;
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
      const s = clamp(parseUnitOrPercent(components[1], 1), 0, 1);
      const l = clamp(parseUnitOrPercent(components[2], 1), 0, 1);
      if (![h, s, l].every(Number.isFinite)) return null;
      const a = alphaPart !== null
        ? parseAlpha(alphaPart)
        : (components.length >= 4 ? parseAlpha(components[3]) : 1);
      return { ...hslToRgb(h, s, l), a };
    }

    if (fn === 'hwb') {
      const { components, alphaPart } = splitArgs(body);
      if (components.length < 3) return null;
      const h = parseAngleToDegrees(components[0]);
      const w = clamp(parseUnitOrPercent(components[1], 1), 0, 1);
      const b = clamp(parseUnitOrPercent(components[2], 1), 0, 1);
      if (![h, w, b].every(Number.isFinite)) return null;
      const a = alphaPart !== null ? parseAlpha(alphaPart) : 1;
      return { ...hwbToRgb(h, w, b), a };
    }

    if (fn === 'color') {
      const { components, alphaPart } = splitArgs(body);
      if (components.length < 4) return null;
      const space = components[0];
      const c1 = parseUnitOrPercent(components[1], 1);
      const c2 = parseUnitOrPercent(components[2], 1);
      const c3 = parseUnitOrPercent(components[3], 1);
      if (![c1, c2, c3].every(Number.isFinite)) return null;
      const a = alphaPart !== null ? parseAlpha(alphaPart) : 1;

      if (space === 'srgb') {
        return {
          r: clamp(c1, 0, 1) * 255,
          g: clamp(c2, 0, 1) * 255,
          b: clamp(c3, 0, 1) * 255,
          a,
        };
      }
      if (space === 'srgb-linear') {
        return {
          r: linearToSrgb(c1) * 255,
          g: linearToSrgb(c2) * 255,
          b: linearToSrgb(c3) * 255,
          a,
        };
      }
      if (space === 'display-p3') {
        return { ...displayP3ToRgb(c1, c2, c3), a };
      }
      return null;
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
      const hDeg = parseAngleToDegrees(components[2]);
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

  function isDark(color, threshold = 0.18) {
    return luminance(color) < threshold;
  }

  function rgbToHex(color) {
    if (!color || ![color.r, color.g, color.b].every(Number.isFinite)) return '#ffffff';
    const toHex = (n) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
    return `#${toHex(color.r)}${toHex(color.g)}${toHex(color.b)}`;
  }

  const GRADIENT_STOP_RE =
    /(?:rgba?|hsla?|hwb|oklch|oklab|color)\([^()]+\)|#[0-9a-f]{3,8}\b|\b(?:transparent|black|white|gray|grey|darkgray|darkgrey|lightgray|lightgrey|dimgray|dimgrey|silver|whitesmoke|ivory|snow|ghostwhite|aliceblue|beige|linen|navy|midnightblue|darkslategray|darkslategrey)\b/gi;

  /**
   * Extracts gradient color stops (including transparent stops so fade-out overlays don't look solid opaque).
   * Parses only inside gradient(...) function calls.
   */
  function extractGradientColors(bgImage) {
    if (!bgImage || typeof bgImage !== 'string' || !bgImage.includes('gradient(')) {
      return [];
    }
    const colors = [];
    let idx = 0;
    const lower = bgImage.toLowerCase();
    while (idx < lower.length) {
      const gPos = lower.indexOf('gradient(', idx);
      if (gPos === -1) break;
      const openIdx = gPos + 'gradient'.length;
      let depth = 0;
      let closeIdx = -1;
      for (let i = openIdx; i < bgImage.length; i++) {
        if (bgImage[i] === '(') depth++;
        else if (bgImage[i] === ')') {
          depth--;
          if (depth === 0) {
            closeIdx = i;
            break;
          }
        }
      }
      if (closeIdx === -1) break;
      const body = bgImage.slice(openIdx + 1, closeIdx);
      const matches = body.match(GRADIENT_STOP_RE) || [];
      for (const token of matches) {
        const parsed = parseColor(token);
        if (parsed) colors.push(parsed);
      }
      idx = closeIdx + 1;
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
      a += w;
      if (w <= 0) continue;
      r += c.r * w;
      g += c.g * w;
      b += c.b * w;
      totalW += w;
    }
    if (totalW <= 0) return { r: 0, g: 0, b: 0, a: 0 };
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

  /**
   * Produces a soft-darkened hex equivalent of a light theme-color meta value
   * matching AutoDark's obsidian invert(0.92) + hue-rotate(180deg) feel.
   */
  function darkenThemeColor(color, invertAmount = 0.92) {
    if (!color || !Number.isFinite(color.r)) return '#141414';
    if (luminance(color) < 0.2) return rgbToHex(color);
    // Approximate hue-preserving inversion via inverted lightness in HSL space.
    const r = color.r / 255;
    const g = color.g / 255;
    const b = color.b / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (d !== 0) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      else if (max === g) h = ((b - r) / d + 2) * 60;
      else h = ((r - g) / d + 4) * 60;
    }
    const targetL = clamp(1 - l * invertAmount, 0.08, 0.28);
    const targetS = s * 0.72;
    return rgbToHex({ ...hslToRgb(h, targetS, targetL), a: 1 });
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
    darkenThemeColor,
  };

  root.AutoDarkColor = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
