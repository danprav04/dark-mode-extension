/**
 * Perceptual HSL/luminance color transformations for true Dynamic Dark Mode.
 * Eliminates invert() artifacts (pink navbars, purple-tinted whites, broken saturated headers).
 * Dual-mode: works in Chrome extension scripts and Node.js tests.
 */
(function initAutoDarkPalette(root) {
  'use strict';

  const colorApi =
    (typeof module !== 'undefined' && module.exports && typeof require === 'function'
      ? require('./color.js')
      : root.AutoDarkColor);

  const DARK_SURFACE_MAX_LUM = 0.22;
  const LIGHT_BG_MIN_LUM = 0.34;
  const LIGHT_BG_MIN_L = 0.56;

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function rgbToHsl(color) {
    const r = clamp(color.r / 255, 0, 1);
    const g = clamp(color.g / 255, 0, 1);
    const b = clamp(color.b / 255, 0, 1);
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
    return { h, s, l, a: color.a ?? 1 };
  }

  function hslToRgb(hDeg, s, l, a = 1) {
    const h = ((hDeg % 360) + 360) % 360;
    const sc = clamp(s, 0, 1);
    const lc = clamp(l, 0, 1);
    const c = (1 - Math.abs(2 * lc - 1)) * sc;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = lc - c / 2;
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
      a,
    };
  }

  function formatColor(c) {
    const a = c.a ?? 1;
    if (a >= 0.995) return colorApi.rgbToHex(c);
    const r = Math.round(clamp(c.r, 0, 255));
    const g = Math.round(clamp(c.g, 0, 255));
    const b = Math.round(clamp(c.b, 0, 255));
    return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(2))})`;
  }

  function contrastRatio(c1, c2) {
    const l1 = colorApi.luminance(c1);
    const l2 = colorApi.luminance(c2);
    const bright = Math.max(l1, l2);
    const dark = Math.min(l1, l2);
    return (bright + 0.05) / (dark + 0.05);
  }

  /**
   * Returns true if a background color is a light or pastel neutral/surface
   * that should be darkened (preserving dark navbars, brand banners, and vivid buttons).
   */
  function isBrightPreservedAccent(color) {
    if (!color || (color.a ?? 1) < 0.2) return false;
    const { s, l } = rgbToHsl(color);
    // Vivid saturated pills/badges/buttons (yellow warning, emerald CTA, blue button, bright orange).
    return s >= 0.52 && l >= 0.24 && l <= 0.68;
  }

  function shouldDarkenBackground(color, { isSmallInteractive = false } = {}) {
    if (!color || (color.a ?? 1) < 0.05) return false;
    const lum = colorApi.luminance(color);
    if (lum <= DARK_SURFACE_MAX_LUM) return false;
    const { s, l } = rgbToHsl(color);

    // Keep saturated brand buttons, badges, and swatch chips untouched so colors stay accurate.
    if (isSmallInteractive && s >= 0.42 && l <= 0.68) return false;
    if (isBrightPreservedAccent(color) && isSmallInteractive) return false;

    // Bright/pastel surfaces (white, off-white, tinted gray, pastel cards, pastel navbars) get darkened.
    return lum >= LIGHT_BG_MIN_LUM || l >= LIGHT_BG_MIN_L;
  }

  /**
   * Maps a light/pastel background color onto a clean neutral-obsidian surface ladder.
   * Caps saturation on near-whites so tinted off-whites (#f2f7f3, #f3f5fa) never turn plum or muddy.
   */
  function transformBackground(color, { isSmallInteractive = false, surfaceAnchor = null } = {}) {
    if (!shouldDarkenBackground(color, { isSmallInteractive })) return null;
    const { h, s, l, a } = rgbToHsl(color);

    // Harmonize light cards inside a soft neutral natively dark shell (e.g. Gmail Dark's #2c2c2c)
    // so they blend seamlessly instead of sinking to #131519.
    if (surfaceAnchor && (surfaceAnchor.a ?? 1) >= 0.85) {
      const anc = rgbToHsl(surfaceAnchor);
      if (anc.s < 0.18 && anc.l >= 0.14 && anc.l <= 0.28) {
        let targetL;
        if (l >= 0.96) {
          targetL = anc.l;
        } else if (l >= 0.85) {
          targetL = clamp(anc.l + (0.96 - l) * 0.42, anc.l, 0.34);
        } else if (l >= 0.65) {
          targetL = clamp(anc.l + 0.046 + (0.85 - l) * 0.26, anc.l, 0.36);
        } else {
          targetL = clamp(anc.l + 0.098, anc.l, 0.38);
        }
        const targetS = s < 0.14 ? Math.min(anc.s, 0.06) : Math.min(0.32, s * 0.42);
        const targetH = targetS < 0.04 ? anc.h : h;
        return formatColor(hslToRgb(targetH, targetS, targetL, a));
      }
    }

    let targetL;
    if (l >= 0.96) {
      // Pure white -> #131519 (slight neutral depth without harsh #000).
      targetL = 0.085 + (1 - l) * 0.45;
    } else if (l >= 0.85) {
      // Light grays/cards (#f5f6f8..#dadde2) -> #16181e..#20232b.
      targetL = 0.103 + (0.96 - l) * 0.48;
    } else if (l >= 0.65) {
      // Soft chips/dividers -> #21242c..#2b2f3a.
      targetL = 0.156 + (0.85 - l) * 0.34;
    } else {
      // Medium-light tones -> rich dark surface preserving separation.
      targetL = clamp(0.224 + (0.65 - l) * 0.14, 0.18, 0.28);
    }

    // Strongly desaturate near-whites and subtle tints; softly preserve hue on true colored pastels.
    let targetS;
    if (s < 0.14) targetS = s * 0.35;
    else if (s < 0.32) targetS = Math.min(0.11, s * 0.42);
    else if (l >= 0.88) targetS = Math.min(0.22, s * 0.34);
    else targetS = Math.min(0.42, s * 0.52);

    // Subtle cool-slate neutrality on almost-white tones (#fff -> #131519 instead of dead #151515).
    const targetH = targetS < 0.04 ? 220 : h;
    const finalS = targetS < 0.04 && l >= 0.94 ? 0.08 : targetS;

    return formatColor(hslToRgb(targetH, finalS, targetL, a));
  }

  /**
   * Lifts dark text/link colors for comfortable WCAG contrast against a dark background.
   * Leaves text untouched if sitting over an untouched light surface (e.g. yellow badge).
   */
  function transformText(color, effectiveBg = { r: 19, g: 21, b: 25, a: 1 }) {
    if (!color || (color.a ?? 1) < 0.15) return null;
    const bgLum = colorApi.luminance(effectiveBg);
    // Do NOT brighten text that sits over a preserved light badge/surface.
    if (bgLum > 0.38) return null;

    const existingRatio = contrastRatio(color, effectiveBg);
    const { h, s, l, a } = rgbToHsl(color);

    // Already readable on dark surface.
    if (existingRatio >= 4.8 && colorApi.luminance(color) >= 0.32) return null;
    // Skip very light text already designed for dark surfaces.
    if (l >= 0.72 && existingRatio >= 4.2) return null;

    // Map dark neutral text -> #e8eaee..#aeb4c0; preserve hues for colored links/accents!
    const isColored = s >= 0.28;
    let targetL;
    if (l <= 0.18) targetL = isColored ? 0.73 : 0.91;
    else if (l <= 0.35) targetL = isColored ? 0.74 : 0.84 - (l - 0.18) * 0.4;
    else if (l <= 0.55) targetL = isColored ? 0.72 : 0.75;
    else targetL = clamp(l + 0.14, 0.7, 0.88);

    const targetS = isColored ? clamp(s * 0.88, 0.45, 0.82) : Math.min(0.08, s * 0.5);
    const targetH = isColored ? h : 220;
    // Lift very faint translucent dark text/icons (e.g. rgba(0,0,0,0.35)) so they stay legible on obsidian.
    const targetA = a < 0.72 && colorApi.luminance(color) < 0.4 ? Math.max(a, 0.72) : a;

    let candidate = hslToRgb(targetH, targetS, targetL, targetA);
    // Guarantee WCAG AA contrast >= 4.5:1 against effective background (alpha-composited when translucent).
    let guard = 0;
    while (
      contrastRatio(colorApi.composite(candidate, effectiveBg), effectiveBg) < 4.6 &&
      targetL < 0.95 &&
      guard < 8
    ) {
      targetL = Math.min(0.96, targetL + 0.05);
      candidate = hslToRgb(targetH, targetS, targetL, targetA);
      guard++;
    }
    return formatColor(candidate);
  }

  /**
   * Adapts borders/dividers so light gray hairlines become subtle dark borders
   * and pure black outlines stay visible instead of vanishing into obsidian.
   */
  function transformBorder(color) {
    if (!color || (color.a ?? 1) < 0.08) return null;
    const { h, s, l, a } = rgbToHsl(color);
    const lum = colorApi.luminance(color);

    // Saturated colored borders (active tabs, error/success outlines) stay vibrant.
    if (s >= 0.5 && lum >= 0.12 && lum <= 0.6) return null;

    if (l >= 0.6) {
      const targetL = clamp(0.18 + (1 - l) * 0.25, 0.17, 0.29);
      const targetS = s < 0.2 ? Math.min(0.09, s * 0.4) : Math.min(0.35, s * 0.5);
      return formatColor(hslToRgb(targetS < 0.04 ? 220 : h, targetS, targetL, a));
    }
    if (lum < 0.08 && s < 0.2) {
      return formatColor(hslToRgb(220, 0.08, 0.28, a));
    }
    return null;
  }

  const LIGHT_NAMED_COLOR_PATTERN =
    'white|whitesmoke|ivory|snow|ghostwhite|aliceblue|beige|linen|cream|lightgray|lightgrey|silver|gainsboro|azure|mintcream|honeydew|lavender|lavenderblush|mistyrose|oldlace|seashell|floralwhite|cornsilk|antiquewhite|blanchedalmond|bisque|papayawhip|lemonchiffon|lightyellow|lightcyan|wheat|moccasin|navajowhite';

  const GRADIENT_COLOR_TOKEN_RE = new RegExp(
    `(?:rgba?|hsla?|hwb|oklch|oklab|color)\\([^()]+\\)|#[0-9a-f]{3,8}\\b|\\b(?:${LIGHT_NAMED_COLOR_PATTERN})\\b`,
    'gi',
  );

  /**
   * Rewrites light stops inside CSS linear/radial/conic gradients while leaving dark gradients
   * and url(...) photo layers untouched. Returns null if nothing changed.
   */
  function transformGradient(bgImage) {
    if (!bgImage || typeof bgImage !== 'string' || !bgImage.includes('gradient(')) {
      return null;
    }

    let changed = false;
    let out = '';
    let idx = 0;
    const lower = bgImage.toLowerCase();

    while (idx < bgImage.length) {
      const gPos = lower.indexOf('gradient(', idx);
      if (gPos === -1) {
        out += bgImage.slice(idx);
        break;
      }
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
      if (closeIdx === -1) {
        out += bgImage.slice(idx);
        break;
      }

      out += bgImage.slice(idx, openIdx + 1);
      const body = bgImage.slice(openIdx + 1, closeIdx);
      out += body.replace(GRADIENT_COLOR_TOKEN_RE, (match) => {
        const parsed = colorApi.parseColor(match);
        if (!parsed || (parsed.a ?? 1) < 0.05) return match;
        const dark = transformBackground(parsed, { isSmallInteractive: false });
        if (!dark) return match;
        changed = true;
        return dark;
      });
      out += ')';
      idx = closeIdx + 1;
    }

    return changed ? out : null;
  }

  function splitTopLevelCommas(str) {
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        parts.push(str.slice(start, i).trim());
        start = i + 1;
      }
    }
    if (start < str.length) parts.push(str.slice(start).trim());
    return parts;
  }

  /**
   * Adapts light solid box-shadow hairlines/rings (e.g. Material 3 / Drive
   * `inset 0 -1px 0 #dadce0` row dividers) while preserving dark drop shadows
   * and colored focus rings. Returns null if nothing changed.
   */
  function transformBoxShadow(boxShadow) {
    if (!boxShadow || typeof boxShadow !== 'string' || boxShadow === 'none') return null;
    const colorRe = new RegExp(
      `(?:rgba?|hsla?|hwb|oklch|oklab|color)\\([^()]+\\)|#[0-9a-f]{3,8}\\b|\\b(?:${LIGHT_NAMED_COLOR_PATTERN})\\b`,
      'gi',
    );
    const shadows = splitTopLevelCommas(boxShadow);
    let changed = false;

    const rewritten = shadows.map((shadow) => {
      if (!shadow || shadow === 'none') return shadow;
      return shadow.replace(colorRe, (token) => {
        const parsed = colorApi.parseColor(token);
        if (!parsed || (parsed.a ?? 1) < 0.08) return token;
        const { s, l } = rgbToHsl(parsed);
        // Only darken neutral/near-neutral light shadows (white-gray dividers & rings).
        if (l < 0.6 || s >= 0.45) return token;
        const dark = transformBorder(parsed);
        if (!dark) return token;
        changed = true;
        return dark;
      });
    });

    return changed ? rewritten.join(', ') : null;
  }

  const api = {
    rgbToHsl,
    hslToRgb,
    contrastRatio,
    shouldDarkenBackground,
    isBrightPreservedAccent,
    transformBackground,
    transformText,
    transformBorder,
    transformGradient,
    transformBoxShadow,
  };

  root.AutoDarkPalette = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
