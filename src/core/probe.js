/**
 * Multi-signal website dark-mode detector.
 * Determines whether a page is already rendered in dark mode before applying any theme changes.
 * Dual-mode: pure evaluation logic works in Node.js tests; DOM collection runs in content scripts.
 */
(function initAutoDarkProbe(root) {
  'use strict';

  const colorApi =
    (typeof module !== 'undefined' && module.exports && typeof require === 'function'
      ? require('./color.js')
      : root.AutoDarkColor);

  const MEDIA_TAGS = new Set([
    'IMG',
    'VIDEO',
    'PICTURE',
    'SVG',
    'PATH',
    'CIRCLE',
    'RECT',
    'POLYGON',
    'G',
    'CANVAS',
    'IFRAME',
    'OBJECT',
    'EMBED',
  ]);

  const DARK_THEME_TOKENS = new Set([
    'dark',
    'dark-mode',
    'dark-theme',
    'theme-dark',
    'night',
    'night-mode',
    'is-dark',
    'sl-theme-dark',
    'dim',
    'obsidian',
    'midnight',
  ]);

  const LIGHT_THEME_TOKENS = new Set([
    'light',
    'light-mode',
    'light-theme',
    'theme-light',
    'day',
    'day-mode',
    'is-light',
    'sl-theme-light',
  ]);

  const THEME_ATTR_NAMES = [
    'data-theme',
    'data-color-mode',
    'data-bs-theme',
    'data-mode',
    'data-ui-theme',
    'data-appearance',
    'data-scheme',
    'theme',
  ];

  const DARK_BG_THRESHOLD = 0.28;
  const STRONG_LIGHT_BG_THRESHOLD = 0.55;
  const PROBE_FILL_ATTR = 'data-autodark-fill';

  function round(n, decimals = 3) {
    const f = Math.pow(10, decimals);
    return Math.round(n * f) / f;
  }

  /**
   * Pure decision engine turning collected DOM signals into a verdict.
   * Exported separately so dozens of real-world site profiles can be unit tested directly.
   */
  function evaluateSignals(signals) {
    const {
      rootBgLum = 1,
      viewportMedianLum = null,
      viewportDarkRatio = 0,
      viewportSamples = 0,
      textMedianLum = null,
      textSamples = 0,
      colorScheme = 'normal',
      prefersDark = false,
      themeAttr = 'none',
      bgHex = '#ffffff',
      textHex = null,
    } = signals || {};

    const schemeTokens = String(colorScheme || '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const hasDarkScheme = schemeTokens.includes('dark');
    const hasLightScheme = schemeTokens.includes('light');
    const explicitDarkOnly = hasDarkScheme && !hasLightScheme;
    const explicitLightOnly = hasLightScheme && !hasDarkScheme;
    const lightDarkScheme = hasDarkScheme && hasLightScheme;

    const hasViewport = viewportSamples >= 3 && viewportMedianLum !== null;
    const primaryBgLum = hasViewport ? viewportMedianLum : rootBgLum;
    const bgLabel = `bg ${bgHex}`;
    const textLabel = textHex ? `, text ${textHex}` : '';

    // Fast path 1: unmistakable dark viewport surface (not contradicted by dark text on dark bg).
    if (
      hasViewport &&
      viewportDarkRatio >= 0.6 &&
      viewportMedianLum < DARK_BG_THRESHOLD &&
      (textMedianLum === null || textMedianLum >= 0.25 || themeAttr === 'dark' || explicitDarkOnly)
    ) {
      return {
        isDark: true,
        confidence: 'high',
        score: round(Math.min(1, 0.72 + viewportDarkRatio * 0.28)),
        reason: `Dark surface (${bgLabel}${textLabel})`,
        bgHex,
        textHex,
        darkRatio: round(viewportDarkRatio),
        samples: viewportSamples,
      };
    }

    // Fast path 2: unmistakable light viewport surface with dark/neutral text.
    if (
      hasViewport &&
      viewportDarkRatio <= 0.3 &&
      viewportMedianLum > STRONG_LIGHT_BG_THRESHOLD &&
      (textMedianLum === null || textMedianLum < 0.5)
    ) {
      return {
        isDark: false,
        confidence: 'high',
        score: round(Math.max(-1, -0.7 - (1 - viewportDarkRatio) * 0.25)),
        reason: `Light surface (${bgLabel}${textLabel})`,
        bgHex,
        textHex,
        darkRatio: round(viewportDarkRatio),
        samples: viewportSamples,
      };
    }

    // Weighted scoring for mid-tone themes (slate/charcoal/dim), sparse pages, or mixed layouts.
    let score = 0;

    if (primaryBgLum < 0.15) score += 0.6;
    else if (primaryBgLum < 0.28) score += 0.4;
    else if (primaryBgLum < 0.42) score += 0.15;
    else if (primaryBgLum <= 0.6) score -= 0.15;
    else score -= 0.55;

    if (hasViewport) {
      if (viewportDarkRatio >= 0.7) score += 0.25;
      else if (viewportDarkRatio >= 0.5) score += 0.1;
      else if (viewportDarkRatio <= 0.25) score -= 0.2;
    }

    if (textMedianLum !== null && textSamples >= 1) {
      if (textMedianLum >= 0.55) score += 0.25;
      else if (textMedianLum >= 0.4) score += 0.1;
      else if (textMedianLum <= 0.28) score -= 0.25;
    }

    if (explicitDarkOnly) score += 0.25;
    else if (lightDarkScheme && prefersDark && rootBgLum < 0.35) score += 0.1;
    else if (explicitLightOnly) score -= 0.1;

    if (themeAttr === 'dark') score += 0.15;
    else if (themeAttr === 'light') score -= 0.15;

    const isDark = score >= 0.25;
    const absScore = Math.abs(score);
    const confidence = absScore >= 0.55 ? 'high' : absScore >= 0.3 ? 'medium' : 'low';

    let reason;
    if (isDark) {
      reason = explicitDarkOnly && primaryBgLum >= 0.28
        ? `Dark color-scheme (${bgLabel}${textLabel})`
        : `Dark theme (${bgLabel}${textLabel})`;
    } else {
      reason = `Light theme (${bgLabel}${textLabel})`;
    }

    return {
      isDark,
      confidence,
      score: round(score),
      reason,
      bgHex,
      textHex,
      darkRatio: round(viewportDarkRatio),
      samples: viewportSamples,
    };
  }

  function detectThemeAttribute(doc) {
    let sawDark = false;
    let sawLight = false;
    const roots = [doc.documentElement, doc.body].filter(Boolean);

    for (const el of roots) {
      for (const attr of THEME_ATTR_NAMES) {
        const val = el.getAttribute && el.getAttribute(attr);
        if (!val) continue;
        const normalized = val.trim().toLowerCase();
        if (DARK_THEME_TOKENS.has(normalized)) sawDark = true;
        else if (LIGHT_THEME_TOKENS.has(normalized)) sawLight = true;
      }
      if (el.classList) {
        for (const cls of el.classList) {
          const normalized = cls.toLowerCase();
          if (DARK_THEME_TOKENS.has(normalized)) sawDark = true;
          else if (LIGHT_THEME_TOKENS.has(normalized)) sawLight = true;
        }
      }
    }

    if (sawDark && !sawLight) return 'dark';
    if (sawLight && !sawDark) return 'light';
    return 'none';
  }

  function readColorScheme(win, doc) {
    const html = doc.documentElement;
    const body = doc.body;
    const htmlScheme = html ? win.getComputedStyle(html).colorScheme : '';
    if (htmlScheme && htmlScheme !== 'normal') return htmlScheme;

    const bodyScheme = body ? win.getComputedStyle(body).colorScheme : '';
    if (bodyScheme && bodyScheme !== 'normal') return bodyScheme;

    const meta = doc.querySelector && doc.querySelector('meta[name="color-scheme"]');
    if (meta && meta.content) return meta.content.trim().toLowerCase();

    return 'normal';
  }

  function resolveLayerColor(style) {
    const bg = colorApi.parseColor(style.backgroundColor);
    if (bg && bg.a >= 0.05) return bg;

    const bgImg = style.backgroundImage;
    if (bgImg && bgImg.includes('gradient(') && !bgImg.includes('url(')) {
      const stops = colorApi.extractGradientColors(bgImg);
      const avg = colorApi.averageColors(stops);
      if (avg && avg.a >= 0.05) return avg;
    }
    return null;
  }

  function isRasterBackgroundOnly(style) {
    const bgImg = style.backgroundImage;
    if (!bgImg || !bgImg.includes('url(')) return false;
    const bg = colorApi.parseColor(style.backgroundColor);
    return !bg || bg.a < 0.6;
  }

  function resolveCanvasBase(colorScheme, prefersDark) {
    const tokens = String(colorScheme || '').toLowerCase().split(/\s+/).filter(Boolean);
    const hasDark = tokens.includes('dark');
    const hasLight = tokens.includes('light');
    if (hasDark && (!hasLight || prefersDark)) {
      return { r: 18, g: 18, b: 18, a: 1 };
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }

  function resolveRootBackground(win, doc, canvasBase) {
    const html = doc.documentElement;
    const body = doc.body;
    let resolved = canvasBase;

    if (html) {
      const htmlColor = resolveLayerColor(win.getComputedStyle(html));
      if (htmlColor) resolved = colorApi.composite(htmlColor, resolved);
    }
    if (body) {
      const bodyColor = resolveLayerColor(win.getComputedStyle(body));
      if (bodyColor) resolved = colorApi.composite(bodyColor, resolved);
    }
    return resolved;
  }

  function sampleViewportBackgrounds(win, doc, rootBg) {
    const width = win.innerWidth || doc.documentElement.clientWidth || 0;
    const height = win.innerHeight || doc.documentElement.clientHeight || 0;
    if (width < 40 || height < 40 || typeof doc.elementsFromPoint !== 'function') {
      return { colors: [], lums: [], darkRatio: 0 };
    }

    const xs = [0.14, 0.32, 0.5, 0.68, 0.86];
    const ys = [0.18, 0.35, 0.52, 0.69, 0.86];
    const colors = [];
    const lums = [];

    for (const fy of ys) {
      for (const fx of xs) {
        const x = Math.min(width - 1, Math.max(0, Math.round(width * fx)));
        const y = Math.min(height - 1, Math.max(0, Math.round(height * fy)));
        const stack = doc.elementsFromPoint(x, y);
        if (!stack || stack.length === 0) continue;

        let skippedPhoto = false;
        const layers = [];

        for (const el of stack) {
          if (!el || el.nodeType !== 1) continue;
          const tag = el.tagName.toUpperCase();
          if (tag === 'HTML' || tag === 'BODY') break;
          if (MEDIA_TAGS.has(tag)) {
            if (layers.length === 0) skippedPhoto = true;
            break;
          }

          const style = win.getComputedStyle(el);
          if (style.visibility === 'hidden' || parseFloat(style.opacity || '1') < 0.15) {
            continue;
          }

          if (layers.length === 0 && isRasterBackgroundOnly(style)) {
            skippedPhoto = true;
            break;
          }

          const layer = resolveLayerColor(style);
          if (layer) {
            layers.push(layer);
            if (layer.a >= 0.96) break;
          }
        }

        if (skippedPhoto && layers.length === 0) {
          continue;
        }

        let finalColor = rootBg;
        for (let i = layers.length - 1; i >= 0; i--) {
          finalColor = colorApi.composite(layers[i], finalColor);
        }

        colors.push(finalColor);
        lums.push(colorApi.luminance(finalColor));
      }
    }

    if (lums.length === 0) {
      return { colors: [], lums: [], darkRatio: 0 };
    }

    const darkCount = lums.filter((l) => l < DARK_BG_THRESHOLD).length;
    return {
      colors,
      lums,
      darkRatio: darkCount / lums.length,
    };
  }

  function hasDirectText(el) {
    if (!el.childNodes) return false;
    for (let i = 0; i < el.childNodes.length; i++) {
      const node = el.childNodes[i];
      if (node.nodeType === 3 && node.nodeValue && node.nodeValue.trim().length >= 2) {
        return true;
      }
    }
    return false;
  }

  function sampleTextColors(win, doc) {
    const body = doc.body;
    if (!body || typeof doc.querySelectorAll !== 'function') {
      return { colors: [], lums: [] };
    }

    const candidates = body.querySelectorAll(
      'main p, article p, h1, h2, h3, p, a, li, td, label, button, span, div',
    );
    const maxInspect = Math.min(candidates.length, 160);
    const vh = win.innerHeight || 800;
    const vw = win.innerWidth || 1200;
    const colors = [];
    const lums = [];

    for (let i = 0; i < maxInspect && lums.length < 24; i++) {
      const el = candidates[i];
      if (!hasDirectText(el)) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < 12 || rect.height < 8) continue;
      if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) continue;

      const style = win.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (parseFloat(style.opacity || '1') < 0.25) continue;

      const parsed = colorApi.parseColor(style.color);
      if (!parsed || parsed.a < 0.35) continue;

      colors.push(parsed);
      lums.push(colorApi.luminance(parsed));
    }

    return { colors, lums };
  }

  function representativeColor(colors, fallback) {
    if (!colors || colors.length === 0) return fallback;
    const targetLum = colorApi.median(colors.map((c) => colorApi.luminance(c)));
    let best = colors[0];
    let bestDist = Infinity;
    for (const c of colors) {
      const dist = Math.abs(colorApi.luminance(c) - targetLum);
      if (dist < bestDist) {
        bestDist = dist;
        best = c;
      }
    }
    return best;
  }

  function collectDomSignals(win, doc) {
    const html = doc.documentElement;
    // Temporarily strip AutoDark's root white-backdrop fallback so re-probes always read true site colors.
    const hadFillAttr = html && html.hasAttribute && html.hasAttribute(PROBE_FILL_ATTR);
    if (hadFillAttr) {
      html.removeAttribute(PROBE_FILL_ATTR);
    }

    try {
      const prefersDark = Boolean(
        win.matchMedia && win.matchMedia('(prefers-color-scheme: dark)').matches,
      );
      const colorScheme = readColorScheme(win, doc);
      const themeAttr = detectThemeAttribute(doc);
      const canvasBase = resolveCanvasBase(colorScheme, prefersDark);
      const rootBg = resolveRootBackground(win, doc, canvasBase);
      const rootBgLum = colorApi.luminance(rootBg);

      const vp = sampleViewportBackgrounds(win, doc, rootBg);
      const txt = sampleTextColors(win, doc);

      const repBg = vp.colors.length >= 3 ? representativeColor(vp.colors, rootBg) : rootBg;
      const repText = txt.colors.length > 0 ? representativeColor(txt.colors, null) : null;

      return {
        rootBgLum,
        viewportMedianLum: vp.lums.length > 0 ? colorApi.median(vp.lums) : null,
        viewportDarkRatio: vp.darkRatio,
        viewportSamples: vp.lums.length,
        textMedianLum: txt.lums.length > 0 ? colorApi.median(txt.lums) : null,
        textSamples: txt.lums.length,
        colorScheme,
        prefersDark,
        themeAttr,
        bgHex: colorApi.rgbToHex(repBg),
        textHex: repText ? colorApi.rgbToHex(repText) : null,
        rootIsTransparent: (() => {
          const hCol = html ? resolveLayerColor(win.getComputedStyle(html)) : null;
          const bCol = doc.body ? resolveLayerColor(win.getComputedStyle(doc.body)) : null;
          const hA = hCol ? hCol.a : 0;
          const bA = bCol ? bCol.a : 0;
          return hA < 0.5 && bA < 0.5;
        })(),
      };
    } finally {
      if (hadFillAttr && html) {
        html.setAttribute(PROBE_FILL_ATTR, '1');
      }
    }
  }

  function probeDocument(win, doc) {
    const signals = collectDomSignals(win, doc);
    const verdict = evaluateSignals(signals);
    return {
      ...verdict,
      rootIsTransparent: signals.rootIsTransparent,
      themeAttr: signals.themeAttr,
      colorScheme: signals.colorScheme,
    };
  }

  const api = {
    DARK_BG_THRESHOLD,
    PROBE_FILL_ATTR,
    evaluateSignals,
    detectThemeAttribute,
    collectDomSignals,
    probeDocument,
  };

  root.AutoDarkProbe = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
