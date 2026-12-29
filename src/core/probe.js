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

  const THEME_ATTR_NAMES = Object.freeze([
    'data-theme',
    'data-color-mode',
    'data-color-scheme',
    'data-bs-theme',
    'data-mantine-color-scheme',
    'data-mui-color-scheme',
    'data-joy-color-scheme',
    'data-mode',
    'data-theme-mode',
    'data-ui-theme',
    'data-appearance',
    'data-scheme',
    'data-effective-theme',
    'data-chakra-theme',
    'theme',
  ]);

  // Perceptual contrast midpoint (~#767676); avoids mistaking medium-light grays for dark themes.
  const DARK_BG_THRESHOLD = 0.18;
  const STRONG_LIGHT_BG_THRESHOLD = 0.5;
  const PROBE_ROOT_ATTR = 'data-autodark';
  const PROBE_FILL_ATTR = 'data-autodark-fill';
  const PROBE_READY_ATTR = 'data-autodark-ready';

  function round(n, decimals = 3) {
    const f = Math.pow(10, decimals);
    return Math.round(n * f) / f;
  }

  /**
   * Pure decision engine turning collected DOM signals into a verdict.
   * Exported separately so real-world site profiles can be unit tested directly.
   */
  function evaluateSignals(signals) {
    const {
      rootBgLum = 1,
      viewportMedianLum = null,
      viewportDarkRatio = 0,
      viewportSamples = 0,
      textMedianLum = null,
      textSamples = 0,
      mainArticleLight = false,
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

    // If a tall dark hero covers the first viewport above a long light article, treat the page as light.
    if (mainArticleLight && primaryBgLum < DARK_BG_THRESHOLD && themeAttr !== 'dark' && !explicitDarkOnly) {
      return {
        isDark: false,
        confidence: 'medium',
        score: -0.35,
        reason: `Light article below dark hero (${bgLabel}${textLabel})`,
        bgHex,
        textHex,
        darkRatio: round(viewportDarkRatio),
        samples: viewportSamples,
      };
    }

    // Fast path 1: unmistakable dark viewport surface.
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

    // Weighted scoring for dim/charcoal themes, sparse pages, or mixed layouts.
    let score = 0;

    if (primaryBgLum < 0.1) score += 0.6;
    else if (primaryBgLum < 0.18) score += 0.42;
    else if (primaryBgLum < 0.32) score += 0.12;
    else if (primaryBgLum <= 0.55) score -= 0.18;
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
    else if (lightDarkScheme && prefersDark && rootBgLum < 0.28) score += 0.1;
    else if (explicitLightOnly) score -= 0.1;

    if (themeAttr === 'dark') score += 0.15;
    else if (themeAttr === 'light') score -= 0.15;

    const isDark = score >= 0.25;
    const absScore = Math.abs(score);
    const confidence = absScore >= 0.55 ? 'high' : absScore >= 0.3 ? 'medium' : 'low';

    let reason;
    if (isDark) {
      reason = explicitDarkOnly && primaryBgLum >= DARK_BG_THRESHOLD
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
    const htmlScheme = html ? (win.getComputedStyle(html).colorScheme || '').trim().toLowerCase() : '';
    const bodyScheme = body ? (win.getComputedStyle(body).colorScheme || '').trim().toLowerCase() : '';

    // Respect strict body-level single-scheme overrides when html is normal or ambiguous "light dark".
    const bodyIsStrict = bodyScheme === 'dark' || bodyScheme === 'light';
    if (bodyIsStrict && (!htmlScheme || htmlScheme === 'normal' || htmlScheme.includes(' '))) {
      return bodyScheme;
    }
    if (htmlScheme && htmlScheme !== 'normal') return htmlScheme;
    if (bodyScheme && bodyScheme !== 'normal') return bodyScheme;

    const meta = doc.querySelector && doc.querySelector('meta[name="color-scheme"]');
    if (meta && meta.content) return meta.content.trim().toLowerCase();

    return 'normal';
  }

  /** Composites CSS gradient background-image over background-color when both exist. */
  function resolveLayerColor(style) {
    const bg = colorApi.parseColor(style.backgroundColor);
    const hasBg = Boolean(bg && bg.a >= 0.05);

    const bgImg = style.backgroundImage;
    let gradAvg = null;
    if (bgImg && bgImg.includes('gradient(')) {
      const stops = colorApi.extractGradientColors(bgImg);
      const avg = colorApi.averageColors(stops);
      if (avg && avg.a >= 0.05) gradAvg = avg;
    }

    if (gradAvg && hasBg) return colorApi.composite(gradAvg, bg);
    if (gradAvg) return gradAvg;
    if (hasBg) return bg;
    return null;
  }

  function isRasterBackgroundOnly(style) {
    const bgImg = style.backgroundImage;
    if (!bgImg || !bgImg.includes('url(')) return false;
    // If paired with a strong opaque gradient overlay, let resolveLayerColor evaluate it.
    if (bgImg.includes('gradient(')) {
      const stops = colorApi.extractGradientColors(bgImg);
      const avg = colorApi.averageColors(stops);
      if (avg && avg.a >= 0.5) return false;
    }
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

  /** Pierces open Shadow DOM roots when collecting stacked elements at (x, y). */
  function deepElementsFromPoint(doc, x, y, maxDepth = 6) {
    if (typeof doc.elementsFromPoint !== 'function') return [];
    const result = [];
    const seen = new Set();

    function walk(rootNode, depth) {
      if (depth > maxDepth || typeof rootNode.elementsFromPoint !== 'function') return;
      const stack = rootNode.elementsFromPoint(x, y);
      for (const el of stack) {
        if (!el || seen.has(el)) continue;
        seen.add(el);
        if (el.shadowRoot && typeof el.shadowRoot.elementsFromPoint === 'function') {
          walk(el.shadowRoot, depth + 1);
        }
        result.push(el);
      }
    }

    walk(doc, 0);
    return result;
  }

  function isModalSemanticElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    if (tag === 'DIALOG') return true;
    if (typeof el.getAttribute !== 'function') return false;
    const role = (el.getAttribute('role') || '').trim().toLowerCase();
    if (role === 'dialog' || role === 'alertdialog') return true;
    const ariaModal = (el.getAttribute('aria-modal') || '').trim().toLowerCase();
    return ariaModal === 'true';
  }

  function hasModalSemanticAncestor(el, maxDepth = 24) {
    let curr = el;
    let steps = 0;
    while (curr && steps < maxDepth) {
      const tag = curr.tagName ? curr.tagName.toUpperCase() : '';
      if (tag === 'HTML' || tag === 'BODY') return false;
      if (isModalSemanticElement(curr)) return true;
      if (curr.parentElement) {
        curr = curr.parentElement;
      } else if (typeof curr.getRootNode === 'function') {
        const rn = curr.getRootNode();
        curr = rn && rn.host ? rn.host : null;
      } else {
        curr = null;
      }
      steps++;
    }
    return false;
  }

  function coversMostOfViewport(el, vw, vh) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    const rect = el.getBoundingClientRect();
    return rect.width >= vw * 0.72 && rect.height >= vh * 0.72;
  }

  /**
   * Detects modal/dialog/lightbox/file-viewer overlays in a front-to-back elementsFromPoint stack
   * so dark preview scrims (e.g. OneDrive/SharePoint PDF viewer) never make a light page look dark.
   * Returns { cutIndex, isFullOverlay } where indices 0..cutIndex belong to the overlay layer.
   */
  function findOverlayCut(stack, win, vw, vh, rootBgLum) {
    let cutIndex = -1;
    let isFullOverlay = false;

    for (let i = 0; i < stack.length; i++) {
      const el = stack[i];
      if (!el || el.nodeType !== 1) continue;
      const tag = el.tagName ? el.tagName.toUpperCase() : '';
      if (tag === 'HTML' || tag === 'BODY') break;

      const full = coversMostOfViewport(el, vw, vh);
      if (isModalSemanticElement(el)) {
        cutIndex = i;
        if (full) isFullOverlay = true;
        continue;
      }

      if (!full) continue;
      const style = win.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden') continue;
      if (parseFloat(style.opacity || '1') < 0.15) continue;

      const pos = style.position || 'static';
      if (pos !== 'fixed' && pos !== 'absolute') continue;

      const z = parseInt(style.zIndex, 10);
      const highZ = Number.isFinite(z) && z >= 100;
      const layer = resolveLayerColor(style);
      const hasDeeperContent = stack.slice(i + 1).some((below) => {
        if (!below || below.nodeType !== 1) return false;
        const bt = below.tagName ? below.tagName.toUpperCase() : '';
        return bt !== 'HTML' && bt !== 'BODY';
      });
      const hasBackdropTarget = hasDeeperContent || rootBgLum > STRONG_LIGHT_BG_THRESHOLD;

      const isTranslucentScrim =
        Boolean(layer && layer.a >= 0.12 && layer.a < 0.96) &&
        (pos === 'fixed' || highZ) &&
        hasBackdropTarget;
      const isOpaqueHighZOverlay =
        pos === 'fixed' &&
        highZ &&
        hasBackdropTarget;

      if (isTranslucentScrim || isOpaqueHighZOverlay) {
        cutIndex = i;
        isFullOverlay = true;
      }
    }

    return { cutIndex, isFullOverlay };
  }

  function sampleViewportBackgrounds(win, doc, rootBg) {
    const width = win.innerWidth || doc.documentElement.clientWidth || 0;
    const height = win.innerHeight || doc.documentElement.clientHeight || 0;
    if (width < 40 || height < 40 || typeof doc.elementsFromPoint !== 'function') {
      return { colors: [], lums: [], darkRatio: 0, hasModalOverlay: false };
    }

    const rootBgLum = colorApi.luminance(rootBg);
    const xs = [0.14, 0.32, 0.5, 0.68, 0.86];
    const ys = [0.18, 0.35, 0.52, 0.69, 0.86];
    const colors = [];
    const lums = [];
    let fullOverlayPoints = 0;

    for (const fy of ys) {
      for (const fx of xs) {
        const x = Math.min(width - 1, Math.max(0, Math.round(width * fx)));
        const y = Math.min(height - 1, Math.max(0, Math.round(height * fy)));
        const stack = deepElementsFromPoint(doc, x, y);
        if (!stack || stack.length === 0) continue;

        const { cutIndex, isFullOverlay } = findOverlayCut(stack, win, width, height, rootBgLum);
        if (isFullOverlay) fullOverlayPoints++;

        let skippedPhoto = false;
        const layers = [];

        for (let i = cutIndex + 1; i < stack.length; i++) {
          const el = stack[i];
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
      return { colors: [], lums: [], darkRatio: 0, hasModalOverlay: fullOverlayPoints >= 3 };
    }

    const darkCount = lums.filter((l) => l < DARK_BG_THRESHOLD).length;
    return {
      colors,
      lums,
      darkRatio: darkCount / lums.length,
      hasModalOverlay: fullOverlayPoints >= 3,
    };
  }

  /**
   * Detects the common landing-page layout where a dark hero fills the initial viewport
   * while a much taller <main>/<article> body below the fold is actually bright white.
   */
  function detectLightArticleBelowFold(win, doc) {
    const body = doc.body;
    if (!body || typeof doc.querySelectorAll !== 'function') return false;
    const vh = win.innerHeight || 720;
    const vw = win.innerWidth || 1024;
    const sections = doc.querySelectorAll('main, article, [role="main"], section');
    const maxCheck = Math.min(sections.length, 24);
    let tallLightHeight = 0;

    for (let i = 0; i < maxCheck; i++) {
      const el = sections[i];
      const rect = el.getBoundingClientRect();
      if (rect.width < vw * 0.45 || rect.height < vh * 0.45) continue;
      const style = win.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const layer = resolveLayerColor(style);
      if (layer && layer.a >= 0.85 && colorApi.luminance(layer) > STRONG_LIGHT_BG_THRESHOLD) {
        tallLightHeight += rect.height;
        if (tallLightHeight >= vh * 1.1) return true;
      }
    }
    return false;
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

  function isInsideFixedHighZOverlay(el, win, vw, vh, maxDepth = 18) {
    let curr = el;
    let steps = 0;
    while (curr && steps < maxDepth) {
      const tag = curr.tagName ? curr.tagName.toUpperCase() : '';
      if (tag === 'HTML' || tag === 'BODY') return false;
      const style = win.getComputedStyle(curr);
      if (style && style.position === 'fixed') {
        const z = parseInt(style.zIndex, 10);
        if (Number.isFinite(z) && z >= 100 && coversMostOfViewport(curr, vw, vh)) {
          return true;
        }
      }
      if (curr.parentElement) {
        curr = curr.parentElement;
      } else if (typeof curr.getRootNode === 'function') {
        const rn = curr.getRootNode();
        curr = rn && rn.host ? rn.host : null;
      } else {
        curr = null;
      }
      steps++;
    }
    return false;
  }

  function collectTextSamplesFromList(nodes, win, vh, vw, colors, lums, maxInspect, maxSamples, skipOverlays = false) {
    const limit = Math.min(nodes.length, maxInspect);
    for (let i = 0; i < limit && lums.length < maxSamples; i++) {
      const el = nodes[i];
      if (!hasDirectText(el)) continue;
      if (skipOverlays && (hasModalSemanticAncestor(el) || isInsideFixedHighZOverlay(el, win, vw, vh))) {
        continue;
      }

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
  }

  /** Prioritizes primary reading content (<main>, <article>, headings, paragraphs) over navbar links. */
  function sampleTextColors(win, doc, skipOverlays = false) {
    const body = doc.body;
    if (!body || typeof body.querySelectorAll !== 'function') {
      return { colors: [], lums: [] };
    }

    const vh = win.innerHeight || 800;
    const vw = win.innerWidth || 1200;
    const colors = [];
    const lums = [];

    const primaryNodes = body.querySelectorAll('main p, article p, main h1, main h2, article h1, article h2, p, h1, h2, h3');
    collectTextSamplesFromList(primaryNodes, win, vh, vw, colors, lums, 120, 24, skipOverlays);

    if (lums.length < 10) {
      const secondaryNodes = body.querySelectorAll('li, td, label, span, div, a');
      collectTextSamplesFromList(secondaryNodes, win, vh, vw, colors, lums, 120, 24, skipOverlays);
    }

    // Peek inside a few open Shadow DOM hosts when main document text is sparse.
    if (lums.length < 8) {
      const hosts = body.querySelectorAll('*');
      const maxHosts = Math.min(hosts.length, 80);
      for (let i = 0; i < maxHosts && lums.length < 24; i++) {
        const sr = hosts[i].shadowRoot;
        if (!sr || typeof sr.querySelectorAll !== 'function') continue;
        const inner = sr.querySelectorAll('p, h1, h2, h3, span, div');
        collectTextSamplesFromList(inner, win, vh, vw, colors, lums, 40, 24, skipOverlays);
      }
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
    // Temporarily strip AutoDark's own root attributes and mark ready="probing" (while freezing
    // CSS transitions!) so probes ALWAYS read true un-veiled, un-transitioned site colors.
    const prevRootAttr = html && html.getAttribute ? html.getAttribute(PROBE_ROOT_ATTR) : null;
    const prevReadyAttr = html && html.getAttribute ? html.getAttribute(PROBE_READY_ATTR) : null;
    const hadFillAttr = Boolean(html && html.hasAttribute && html.hasAttribute(PROBE_FILL_ATTR));
    const hadFreezeAttr = Boolean(html && html.hasAttribute && html.hasAttribute('data-autodark-freeze'));
    const needsFreeze = prevRootAttr !== null || prevReadyAttr === null;
    if (needsFreeze && html && !hadFreezeAttr) {
      html.setAttribute('data-autodark-freeze', '1');
    }
    if (prevRootAttr !== null && html) html.removeAttribute(PROBE_ROOT_ATTR);
    if (hadFillAttr && html) html.removeAttribute(PROBE_FILL_ATTR);
    if (prevReadyAttr === null && html) html.setAttribute(PROBE_READY_ATTR, 'probing');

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
      const txt = sampleTextColors(win, doc, Boolean(vp.hasModalOverlay));
      const mainArticleLight = vp.darkRatio >= 0.55 ? detectLightArticleBelowFold(win, doc) : false;

      const repBg = vp.colors.length >= 3 ? representativeColor(vp.colors, rootBg) : rootBg;
      const repText = txt.colors.length > 0 ? representativeColor(txt.colors, null) : null;

      return {
        rootBgLum,
        viewportMedianLum: vp.lums.length > 0 ? colorApi.median(vp.lums) : null,
        viewportDarkRatio: vp.darkRatio,
        viewportSamples: vp.lums.length,
        hasModalOverlay: Boolean(vp.hasModalOverlay),
        textMedianLum: txt.lums.length > 0 ? colorApi.median(txt.lums) : null,
        textSamples: txt.lums.length,
        mainArticleLight,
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
      if (prevRootAttr !== null && html) html.setAttribute(PROBE_ROOT_ATTR, prevRootAttr);
      if (hadFillAttr && html) html.setAttribute(PROBE_FILL_ATTR, '1');
      if (prevReadyAttr === null && html) html.removeAttribute(PROBE_READY_ATTR);
      if (needsFreeze && !hadFreezeAttr && html) {
        // Flush restored styles while transitions are still frozen so no dark->light->dark animation starts.
        if (doc.body && win.getComputedStyle) void win.getComputedStyle(doc.body).backgroundColor;
        html.removeAttribute('data-autodark-freeze');
      }
    }
  }

  function probeDocument(win, doc) {
    const signals = collectDomSignals(win, doc);
    const verdict = evaluateSignals(signals);
    return {
      ...verdict,
      rootBgLum: round(signals.rootBgLum),
      hasModalOverlay: Boolean(signals.hasModalOverlay),
      rootIsTransparent: signals.rootIsTransparent,
      themeAttr: signals.themeAttr,
      colorScheme: signals.colorScheme,
    };
  }

  const api = {
    DARK_BG_THRESHOLD,
    THEME_ATTR_NAMES,
    PROBE_ROOT_ATTR,
    PROBE_FILL_ATTR,
    PROBE_READY_ATTR,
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
