/**
 * Smart CSS dark-mode theme builder and raster background-image helper.
 * Dual-mode: pure CSS builders run in Node.js tests; DOM appliers run in content scripts.
 */
(function initAutoDarkTheme(root) {
  'use strict';

  const colorApi =
    (typeof module !== 'undefined' && module.exports && typeof require === 'function'
      ? require('../core/color.js')
      : root.AutoDarkColor);

  const STYLE_ID = 'autodark-theme-style';
  const ROOT_ATTR = 'data-autodark';
  const FILL_ATTR = 'data-autodark-fill';
  const BG_ATTR = 'data-autodark-bg';

  // Invert slightly below 1.0 so pure white becomes soft obsidian (#141414) instead of harsh #000.
  const INVERT_AMOUNT = 0.92;
  // Exact linear contrast factor to restore full 0..255 dynamic range on counter-inverted media.
  const MEDIA_CONTRAST = Number((1 / (2 * INVERT_AMOUNT - 1)).toFixed(4)); // 1.1905

  const VIDEO_IFRAME_SELECTORS = [
    'iframe[src*="youtube.com/embed"]',
    'iframe[src*="youtube-nocookie.com/embed"]',
    'iframe[src*="player.vimeo.com"]',
    'iframe[src*="player.twitch.tv"]',
    'iframe[src*="loom.com/embed"]',
    'iframe[src*="dailymotion.com/embed"]',
    'iframe[src*="maps.google."]',
  ];

  function buildRootFilter(settings = {}) {
    const brightness = Number.isFinite(Number(settings.brightness)) ? Number(settings.brightness) : 100;
    const contrast = Number.isFinite(Number(settings.contrast)) ? Number(settings.contrast) : 100;
    const warmth = Number.isFinite(Number(settings.warmth)) ? Number(settings.warmth) : 0;

    const parts = [
      `invert(${INVERT_AMOUNT})`,
      'hue-rotate(180deg)',
    ];
    if (brightness !== 100) parts.push(`brightness(${brightness}%)`);
    if (contrast !== 100) parts.push(`contrast(${contrast}%)`);
    if (warmth > 0) parts.push(`sepia(${warmth}%)`);
    return parts.join(' ');
  }

  function buildMediaFilter() {
    return `invert(1) hue-rotate(180deg) contrast(${MEDIA_CONTRAST})`;
  }

  function buildThemeCss(settings = {}) {
    const rootFilter = buildRootFilter(settings);
    const mediaFilter = buildMediaFilter();
    const uninvertTargets = [
      'img',
      'video',
      'object',
      'embed',
      `[${BG_ATTR}="1"]`,
      ...VIDEO_IFRAME_SELECTORS,
    ].join(', ');

    const nestedResetTargets = [
      'img',
      'video',
      'object',
      'embed',
      `[${BG_ATTR}="1"]`,
      ...VIDEO_IFRAME_SELECTORS,
    ].join(', ');

    return `/* AutoDark — applied only to non-dark pages */
html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) {
  filter: ${rootFilter} !important;
  color-scheme: dark;
  min-height: 100%;
}

/* Keep UA default text black before inversion so dark viewport scrollbars never hide bare-HTML text. */
:where(html[${ROOT_ATTR}="on"]:not(:has(:fullscreen))) {
  color: #000000;
}

html[${ROOT_ATTR}="on"][${FILL_ATTR}="1"] {
  background-color: #ffffff !important;
}

html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) :is(input, select, textarea) {
  color-scheme: light;
}

:where(html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) body) {
  color-scheme: light;
}

html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) :is(${uninvertTargets}) {
  filter: ${mediaFilter} !important;
}

/* Avoid double counter-inversion for media nested inside an un-inverted container. */
html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) :is([${BG_ATTR}="1"], object, embed) :is(${nestedResetTargets}) {
  filter: none !important;
}

/* Keep icons inside un-inverted background banners crisp instead of breaking SVG logos. */
html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) picture > img {
  filter: ${mediaFilter} !important;
}
`;
  }

  function ensureStyleElement(doc) {
    let style = doc.getElementById(STYLE_ID);
    if (!style) {
      style = doc.createElement('style');
      style.id = STYLE_ID;
      style.setAttribute('data-autodark-injected', '1');
      const mount = doc.head || doc.documentElement;
      if (mount) mount.appendChild(style);
    }
    return style;
  }

  function applyTheme(doc, settings, { fillRootBg = false } = {}) {
    const html = doc.documentElement;
    if (!html) return false;

    const style = ensureStyleElement(doc);
    const css = buildThemeCss(settings);
    if (style.textContent !== css) {
      style.textContent = css;
    }

    html.setAttribute(ROOT_ATTR, 'on');
    if (fillRootBg) {
      html.setAttribute(FILL_ATTR, '1');
    } else {
      html.removeAttribute(FILL_ATTR);
    }
    return true;
  }

  function updateThemeCss(doc, settings) {
    const style = doc.getElementById(STYLE_ID);
    if (!style) return;
    const css = buildThemeCss(settings);
    if (style.textContent !== css) {
      style.textContent = css;
    }
  }

  function removeTheme(doc) {
    const html = doc.documentElement;
    if (html) {
      html.removeAttribute(ROOT_ATTR);
      html.removeAttribute(FILL_ATTR);
    }

    const style = doc.getElementById(STYLE_ID);
    if (style && style.parentNode) {
      style.parentNode.removeChild(style);
    }

    if (typeof doc.querySelectorAll === 'function') {
      const tagged = doc.querySelectorAll(`[${BG_ATTR}]`);
      for (const el of tagged) {
        el.removeAttribute(BG_ATTR);
      }
    }
  }

  function isRasterBackgroundUrl(bgImage) {
    if (!bgImage || !bgImage.includes('url(')) return false;
    const lower = bgImage.toLowerCase();
    // Skip inline SVG data URLs and .svg assets (often monochrome icons/patterns).
    if (lower.includes('data:image/svg+xml')) return false;
    const urlMatches = lower.match(/url\(([^)]+)\)/g);
    if (!urlMatches) return false;
    return urlMatches.some((u) => !/\.svg(?:[?#"' )]|$)/i.test(u));
  }

  function hasDarkDirectText(el, win) {
    if (!el.childNodes) return false;
    let hasText = false;
    for (let i = 0; i < el.childNodes.length; i++) {
      const node = el.childNodes[i];
      if (node.nodeType === 3 && node.nodeValue && node.nodeValue.trim().length > 0) {
        hasText = true;
        break;
      }
    }
    if (!hasText) return false;
    const fg = colorApi.parseColor(win.getComputedStyle(el).color);
    return Boolean(fg && colorApi.luminance(fg) < 0.25);
  }

  function hasTaggedAncestor(el) {
    let curr = el.parentElement;
    while (curr) {
      if (curr.hasAttribute && curr.hasAttribute(BG_ATTR)) return true;
      curr = curr.parentElement;
    }
    return false;
  }

  /**
   * Scans visible layout elements for large non-repeating raster CSS background images
   * (e.g. hero photos, thumbnails, avatars) so they stay natural instead of inverted.
   */
  function markRasterBackgrounds(win, doc) {
    const html = doc.documentElement;
    if (!html || html.getAttribute(ROOT_ATTR) !== 'on') return 0;
    if (!doc.body || typeof doc.querySelectorAll !== 'function') return 0;

    const candidates = doc.body.querySelectorAll(
      '[style*="background"], section, header, figure, article, div, a, span',
    );
    const maxScan = Math.min(candidates.length, 320);
    let tagged = 0;

    for (let i = 0; i < maxScan; i++) {
      const el = candidates[i];
      if (el.hasAttribute(BG_ATTR)) continue;
      if (hasTaggedAncestor(el)) continue;

      const style = win.getComputedStyle(el);
      if (!isRasterBackgroundUrl(style.backgroundImage)) continue;
      // Leave repeating tile/paper textures alone.
      if (style.backgroundRepeat !== 'no-repeat') continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 80) continue;
      // Skip light textured panels holding dark body text.
      if (hasDarkDirectText(el, win)) continue;

      el.setAttribute(BG_ATTR, '1');
      tagged++;
    }
    return tagged;
  }

  const api = {
    STYLE_ID,
    ROOT_ATTR,
    FILL_ATTR,
    BG_ATTR,
    INVERT_AMOUNT,
    MEDIA_CONTRAST,
    buildRootFilter,
    buildMediaFilter,
    buildThemeCss,
    applyTheme,
    updateThemeCss,
    removeTheme,
    isRasterBackgroundUrl,
    markRasterBackgrounds,
  };

  root.AutoDarkTheme = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
