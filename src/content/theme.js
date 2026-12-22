/**
 * Smart CSS dark-mode theme builder, Shadow DOM media protector,
 * raster background-image scanner, monochrome-logo detector, and theme-color sync.
 * Dual-mode: pure CSS/pattern helpers run in Node.js tests; DOM helpers run in content scripts.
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
  const MONO_LOGO_ATTR = 'data-autodark-mono-logo';
  const SHADOW_STYLE_ATTR = 'data-autodark-shadow';
  const META_CREATED_ATTR = 'data-autodark-meta';
  const META_ORIG_ATTR = 'data-autodark-orig-color';

  // Invert slightly below 1.0 so pure white becomes soft obsidian (#141414) instead of harsh #000.
  const INVERT_AMOUNT = 0.92;

  const VIDEO_IFRAME_SELECTORS = [
    'iframe[src*="youtube.com/embed" i]',
    'iframe[src*="youtube-nocookie.com/embed" i]',
    'iframe[src*="player.vimeo.com" i]',
    'iframe[src*="player.twitch.tv" i]',
    'iframe[src*="loom.com/embed" i]',
    'iframe[src*="dailymotion.com/embed" i]',
    'iframe[src*="maps.google." i]',
    'iframe[src*="google.com/maps/embed" i]',
    'iframe[src*="openstreetmap.org/export/embed" i]',
    'iframe[src*="wistia." i]',
    'iframe[src*="player.bilibili.com" i]',
    'iframe[src*="open.spotify.com/embed" i]',
    'iframe[src*="w.soundcloud.com/player" i]',
    'iframe[src*="streamable.com/" i]',
    'iframe[src*="embed.ted.com" i]',
    'iframe[src*="tiktok.com/embed" i]',
    'iframe[src*="jwplatform.com" i]',
    'iframe[src*="players.brightcove.net" i]',
    'iframe[src*="google.com/recaptcha" i]',
    'iframe[src*="hcaptcha.com" i]',
    'iframe[src*="challenges.cloudflare.com" i]',
  ];

  const QR_CODE_SELECTORS = [
    'img[alt*="qr code" i]',
    'img[alt*="qrcode" i]',
    'img[aria-label*="qr code" i]',
    'img[class*="qrcode" i]',
    'img[class*="qr-code" i]',
    'img[id*="qrcode" i]',
    'img[id*="qr-code" i]',
    'img[src*="qrcode" i]',
    'img[src*="qr-code" i]',
    'canvas[class*="qrcode" i]',
    'canvas[class*="qr-code" i]',
    'canvas[id*="qrcode" i]',
    'canvas[id*="qr-code" i]',
    'canvas[aria-label*="qr" i]',
    'svg[class*="qrcode" i]',
    'svg[class*="qr-code" i]',
    'svg[id*="qrcode" i]',
    'svg[id*="qr-code" i]',
    'svg[aria-label*="qr" i]',
    '[class*="barcode" i] :is(img, canvas, svg)',
  ];

  const BASE_MEDIA_SELECTORS = [
    'img',
    'video',
    'object',
    'embed',
    'input[type="image"]',
  ];

  const RASTER_SCAN_SELECTOR =
    '[style*="background"], main, aside, nav, footer, section, header, figure, article, li, button, div, a, span, body';

  const patchedShadowRoots = new Set();
  const scannedBgNodes = new WeakSet();
  const scannedLogoNodes = new WeakSet();
  let sharedShadowSheet = null;
  let metaObserverSuppress = false;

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

  // Exact polarity reversal without contrast() boost, preventing 8-bit shadow/highlight clipping.
  function buildMediaFilter() {
    return 'invert(1) hue-rotate(180deg)';
  }

  function buildThemeCss(settings = {}) {
    const rootFilter = buildRootFilter(settings);
    const mediaFilter = buildMediaFilter();
    const uninvertTargets = [
      ...BASE_MEDIA_SELECTORS,
      `[${BG_ATTR}="1"]`,
      ...VIDEO_IFRAME_SELECTORS,
      ...QR_CODE_SELECTORS,
    ].join(', ');

    const nestedResetTargets = [
      ...BASE_MEDIA_SELECTORS,
      `[${BG_ATTR}="1"]`,
      ...VIDEO_IFRAME_SELECTORS,
      ...QR_CODE_SELECTORS,
    ].join(', ');

    return `/* AutoDark — applied only to non-dark pages on screen */
@media screen {
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) {
    filter: ${rootFilter} !important;
    color-scheme: dark !important;
    min-height: 100%;
  }

  /* Keep UA default text black before inversion so dark viewport scrollbars never hide bare-HTML text. */
  :where(html[${ROOT_ATTR}="on"]:not(:has(:fullscreen))) {
    color: #000000;
  }

  html[${ROOT_ATTR}="on"][${FILL_ATTR}="1"]:not(:has(:fullscreen)) {
    background-color: #ffffff !important;
  }

  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) :is(input, select, textarea) {
    color-scheme: light;
  }

  :where(html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) body) {
    color-scheme: light;
  }

  /* Soft indigo-tinted text selection after invert(0.92) + hue-rotate(180deg). */
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) ::selection {
    background-color: #d7bf86 !important;
    color: #111111 !important;
  }

  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) :is(${uninvertTargets}) {
    filter: ${mediaFilter} !important;
  }

  /* Avoid double counter-inversion for media nested inside an un-inverted container. */
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) :is([${BG_ATTR}="1"], object, embed) :is(${nestedResetTargets}) {
    filter: none !important;
  }

  /* Keep dark monochrome transparent logos inverted so they remain crisp on obsidian surfaces. */
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) img[${MONO_LOGO_ATTR}="1"] {
    filter: none !important;
  }
}

@media print {
  html[${ROOT_ATTR}="on"] {
    filter: none !important;
    color-scheme: light !important;
    background-color: transparent !important;
  }
  html[${ROOT_ATTR}="on"] * {
    filter: none !important;
  }
}
`;
  }

  function buildShadowMediaCss() {
    const mediaFilter = buildMediaFilter();
    const targets = [
      ...BASE_MEDIA_SELECTORS,
      ...VIDEO_IFRAME_SELECTORS,
      ...QR_CODE_SELECTORS,
    ].join(', ');
    return `@media screen {
  :is(${targets}) { filter: ${mediaFilter} !important; }
  img[${MONO_LOGO_ATTR}="1"] { filter: none !important; }
}`;
  }

  function ensureStyleElement(doc) {
    let style = doc.getElementById(STYLE_ID);
    if (!style) {
      style = doc.createElement('style');
      style.id = STYLE_ID;
      style.setAttribute('data-autodark-injected', '1');
      const mount = doc.head || doc.documentElement;
      if (mount) mount.appendChild(style);
    } else if (doc.head && style.parentNode === doc.documentElement) {
      // Relocate early document_start <style> into <head> once available to avoid hydration quirks.
      doc.head.appendChild(style);
    }
    return style;
  }

  function ensureStyleInHead(doc) {
    if (!doc.head) return;
    const style = doc.getElementById(STYLE_ID);
    if (style && style.parentNode !== doc.head) {
      doc.head.appendChild(style);
    }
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

    syncThemeColorMeta(doc, true);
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

  function clearShadowStyles() {
    for (const sr of patchedShadowRoots) {
      try {
        if (sharedShadowSheet && Array.isArray(sr.adoptedStyleSheets)) {
          sr.adoptedStyleSheets = sr.adoptedStyleSheets.filter((s) => s !== sharedShadowSheet);
        }
        const styleEl = sr.querySelector && sr.querySelector(`style[${SHADOW_STYLE_ATTR}="1"]`);
        if (styleEl && styleEl.parentNode) styleEl.parentNode.removeChild(styleEl);
      } catch {
        // Detached shadow root.
      }
    }
    patchedShadowRoots.clear();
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
      for (const el of doc.querySelectorAll(`[${BG_ATTR}]`)) {
        el.removeAttribute(BG_ATTR);
      }
      for (const el of doc.querySelectorAll(`[${MONO_LOGO_ATTR}]`)) {
        el.removeAttribute(MONO_LOGO_ATTR);
      }
    }

    clearShadowStyles();
    syncThemeColorMeta(doc, false);
  }

  /**
   * Keeps <meta name="theme-color"> aligned with the darkened page so browser UI chrome
   * (titlebars, PWAs, mobile toolbars) matches obsidian instead of glaring white.
   */
  function syncThemeColorMeta(doc, enable) {
    if (!doc || !doc.head || metaObserverSuppress) return;
    metaObserverSuppress = true;
    try {
      const metas = doc.querySelectorAll('meta[name="theme-color"]');
      if (enable) {
        if (metas.length === 0) {
          const meta = doc.createElement('meta');
          meta.setAttribute('name', 'theme-color');
          meta.setAttribute('content', '#141414');
          meta.setAttribute(META_CREATED_ATTR, '1');
          doc.head.appendChild(meta);
        } else {
          for (const meta of metas) {
            if (meta.hasAttribute(META_CREATED_ATTR)) continue;
            if (!meta.hasAttribute(META_ORIG_ATTR)) {
              meta.setAttribute(META_ORIG_ATTR, meta.getAttribute('content') || '');
            }
            const parsed = colorApi.parseColor(meta.getAttribute(META_ORIG_ATTR));
            const darkened = parsed ? colorApi.darkenThemeColor(parsed, INVERT_AMOUNT) : '#141414';
            if (meta.getAttribute('content') !== darkened) {
              meta.setAttribute('content', darkened);
            }
          }
        }
      } else {
        for (const meta of metas) {
          if (meta.hasAttribute(META_CREATED_ATTR)) {
            if (meta.parentNode) meta.parentNode.removeChild(meta);
          } else if (meta.hasAttribute(META_ORIG_ATTR)) {
            const orig = meta.getAttribute(META_ORIG_ATTR);
            meta.setAttribute('content', orig);
            meta.removeAttribute(META_ORIG_ATTR);
          }
        }
      }
    } finally {
      metaObserverSuppress = false;
    }
  }

  /**
   * Injects media counter-inversion styles into open Shadow DOM roots containing media,
   * since document-level CSS cannot cross shadow boundaries.
   */
  function patchShadowDomMedia(doc, rootsToCheck) {
    const html = doc.documentElement;
    if (!html || html.getAttribute(ROOT_ATTR) !== 'on') return 0;

    const candidates = rootsToCheck || (doc.body ? doc.body.querySelectorAll('*') : []);
    const limit = Math.min(candidates.length, 400);
    let patched = 0;

    function visit(el, depth) {
      if (!el || depth > 5) return;
      const sr = el.shadowRoot;
      if (!sr) return;
      if (!patchedShadowRoots.has(sr)) {
        const hasMedia =
          typeof sr.querySelector === 'function' &&
          sr.querySelector('img, video, object, embed, input[type="image"], iframe');
        if (hasMedia) {
          try {
            if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in sr) {
              if (!sharedShadowSheet) {
                sharedShadowSheet = new CSSStyleSheet();
                sharedShadowSheet.replaceSync(buildShadowMediaCss());
              }
              if (!sr.adoptedStyleSheets.includes(sharedShadowSheet)) {
                sr.adoptedStyleSheets = [...sr.adoptedStyleSheets, sharedShadowSheet];
              }
            } else if (doc.createElement) {
              const style = doc.createElement('style');
              style.setAttribute(SHADOW_STYLE_ATTR, '1');
              style.textContent = buildShadowMediaCss();
              sr.appendChild(style);
            }
            patchedShadowRoots.add(sr);
            patched++;
          } catch {
            // Skip shadow roots blocking stylesheet injection.
          }
        }
      }
      if (typeof sr.querySelectorAll === 'function') {
        const nested = sr.querySelectorAll('*');
        const nestedLimit = Math.min(nested.length, 100);
        for (let j = 0; j < nestedLimit; j++) {
          if (nested[j].shadowRoot) visit(nested[j], depth + 1);
        }
      }
    }

    for (let i = 0; i < limit; i++) {
      if (candidates[i] && candidates[i].shadowRoot) {
        visit(candidates[i], 0);
      }
    }
    return patched;
  }

  /** Extracts url(...) tokens respecting quoted strings containing parentheses. */
  function extractUrlTokens(cssValue) {
    const tokens = [];
    let i = 0;
    const lower = cssValue.toLowerCase();
    while (i < cssValue.length) {
      const start = lower.indexOf('url(', i);
      if (start === -1) break;
      let j = start + 4;
      while (j < cssValue.length && /\s/.test(cssValue[j])) j++;
      const quote = cssValue[j] === '"' || cssValue[j] === "'" ? cssValue[j++] : null;
      let token = '';
      while (j < cssValue.length) {
        const ch = cssValue[j];
        if (ch === '\\' && j + 1 < cssValue.length) {
          token += cssValue[j + 1];
          j += 2;
          continue;
        }
        if (quote ? ch === quote : ch === ')') break;
        token += ch;
        j++;
      }
      if (token.trim()) tokens.push(token.trim());
      i = j + 1;
    }
    return tokens;
  }

  function isRasterBackgroundUrl(bgImage) {
    if (!bgImage || typeof bgImage !== 'string') return false;
    const lower = bgImage.toLowerCase();
    if (!lower.includes('url(') && !lower.includes('image-set(')) return false;

    const urls = extractUrlTokens(bgImage);
    if (urls.length > 0) {
      return urls.some((rawUrl) => {
        const u = rawUrl.trim().toLowerCase();
        if (!u || u.startsWith('data:image/svg+xml')) return false;
        if (/\.svg(?:[?#]|$)/i.test(u)) return false;
        return true;
      });
    }

    // Fallback for image-set("photo.webp" 1x) without explicit url().
    const quoted = lower.match(/image-set\(([^)]+)\)/);
    if (!quoted) return false;
    return !/\.svg(?:[?#"' ]|$)|data:image\/svg\+xml/i.test(quoted[1]);
  }

  function isNonRepeatingOrCover(style) {
    const size = (style.backgroundSize || '').toLowerCase();
    if (size.includes('cover') || size.includes('contain')) return true;
    const repeat = (style.backgroundRepeat || '').toLowerCase();
    if (!repeat) return false;
    return repeat.split(',').every((part) => part.trim() === 'no-repeat');
  }

  function hasDarkTextContent(el, win) {
    if (el.childNodes) {
      for (let i = 0; i < el.childNodes.length; i++) {
        const node = el.childNodes[i];
        if (node.nodeType === 3 && node.nodeValue && node.nodeValue.trim().length > 0) {
          const fg = colorApi.parseColor(win.getComputedStyle(el).color);
          if (fg && colorApi.luminance(fg) < 0.18) return true;
          break;
        }
      }
    }
    if (typeof el.querySelectorAll !== 'function') return false;
    const descendants = el.querySelectorAll('h1, h2, h3, h4, p, a, span, li, strong, label');
    const maxCheck = Math.min(descendants.length, 10);
    for (let i = 0; i < maxCheck; i++) {
      const child = descendants[i];
      if (!child.textContent || !child.textContent.trim()) continue;
      const fg = colorApi.parseColor(win.getComputedStyle(child).color);
      if (fg && colorApi.luminance(fg) < 0.18) return true;
    }
    return false;
  }

  function hasTaggedAncestor(el, pendingTagSet) {
    let curr = el.parentElement;
    while (curr) {
      if ((curr.hasAttribute && curr.hasAttribute(BG_ATTR)) || (pendingTagSet && pendingTagSet.has(curr))) {
        return true;
      }
      curr = curr.parentElement;
    }
    return false;
  }

  /**
   * Two-pass read-then-write scanner for large non-repeating/cover raster CSS backgrounds.
   * Avoids forced synchronous reflows and removes stale markers when backgrounds change.
   */
  function markRasterBackgrounds(win, doc, extraElements = null) {
    const html = doc.documentElement;
    if (!html || html.getAttribute(ROOT_ATTR) !== 'on') return 0;
    if (!doc.body || typeof doc.querySelectorAll !== 'function') return 0;

    // Pass 0: prune stale markers whose background image disappeared.
    const staleRemove = [];
    for (const el of doc.querySelectorAll(`[${BG_ATTR}="1"]`)) {
      if (!isRasterBackgroundUrl(win.getComputedStyle(el).backgroundImage)) {
        staleRemove.push(el);
      }
    }

    const rawList = extraElements && extraElements.length > 0
      ? extraElements
      : doc.body.querySelectorAll(RASTER_SCAN_SELECTOR);

    const toRead = [];
    const maxScan = extraElements ? 200 : 450;
    for (let i = 0; i < rawList.length && toRead.length < maxScan; i++) {
      const el = rawList[i];
      if (!el || el.nodeType !== 1) continue;
      if (el.hasAttribute(BG_ATTR)) continue;
      if (!extraElements && scannedBgNodes.has(el)) continue;
      toRead.push(el);
    }

    // Pass 1: batch all reads before mutating DOM.
    const toTag = [];
    const pendingSet = new Set();
    for (const el of toRead) {
      scannedBgNodes.add(el);
      const style = win.getComputedStyle(el);
      if (!isRasterBackgroundUrl(style.backgroundImage)) continue;
      if (!isNonRepeatingOrCover(style)) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 80) continue;
      if (hasDarkTextContent(el, win)) continue;
      if (hasTaggedAncestor(el, pendingSet)) continue;

      toTag.push(el);
      pendingSet.add(el);
    }

    // Pass 2: batch all DOM mutations.
    for (const el of staleRemove) el.removeAttribute(BG_ATTR);
    for (const el of toTag) el.setAttribute(BG_ATTR, '1');

    return toTag.length;
  }

  /**
   * Detects small dark monochrome transparent <img> logos (e.g., black wordmarks/SVG logos)
   * using an offscreen 32x32 canvas so they stay inverted (white-on-dark) instead of vanishing.
   * Silently skips cross-origin tainted images.
   */
  function isMonochromeDarkLogoPixels(rgba) {
    if (!rgba || rgba.length < 4) return false;
    const totalPixels = rgba.length / 4;
    let transparent = 0;
    let opaque = 0;
    let darkOpaque = 0;
    let monoOpaque = 0;

    for (let i = 0; i < rgba.length; i += 4) {
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      const a = rgba[i + 3];
      if (a < 32) {
        transparent++;
        continue;
      }
      if (a < 128) continue;
      opaque++;
      const lum = colorApi.luminance({ r, g, b, a: 1 });
      if (lum < 0.22) darkOpaque++;
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      if (spread <= 45) monoOpaque++;
    }

    if (opaque < 12) return false;
    const transparentRatio = transparent / totalPixels;
    if (transparentRatio < 0.22) return false;
    return (darkOpaque / opaque) >= 0.88 && (monoOpaque / opaque) >= 0.88;
  }

  function markMonochromeLogos(win, doc, extraImages = null) {
    const html = doc.documentElement;
    if (!html || html.getAttribute(ROOT_ATTR) !== 'on') return 0;
    if (!doc.body || typeof doc.createElement !== 'function') return 0;

    const imgs = extraImages && extraImages.length > 0
      ? extraImages
      : doc.body.querySelectorAll('img');
    const limit = Math.min(imgs.length, 60);
    let tagged = 0;

    let canvas = null;
    let ctx = null;

    for (let i = 0; i < limit; i++) {
      const img = imgs[i];
      if (!img || img.tagName !== 'IMG') continue;
      if (scannedLogoNodes.has(img) || img.hasAttribute(MONO_LOGO_ATTR)) continue;
      if (!img.complete || img.naturalWidth < 12 || img.naturalHeight < 12) continue;

      const meta = `${img.alt || ''} ${img.className || ''} ${img.id || ''} ${img.getAttribute('src') || ''}`;
      if (/qr[-_ ]?code|qrcode|barcode|totp/i.test(meta)) {
        scannedLogoNodes.add(img);
        continue;
      }

      const rect = img.getBoundingClientRect();
      if (rect.width < 16 || rect.height < 12 || rect.width > 340 || rect.height > 140) {
        scannedLogoNodes.add(img);
        continue;
      }

      // Focus on logo/icon candidates or PNG/SVG/WebP assets that commonly carry alpha channels.
      const srcLower = (img.currentSrc || img.getAttribute('src') || '').toLowerCase();
      if (/\.(?:jpe?g|jfif|bmp)(?:[?#]|$)/i.test(srcLower)) {
        scannedLogoNodes.add(img);
        continue;
      }

      scannedLogoNodes.add(img);
      try {
        if (!canvas) {
          canvas = doc.createElement('canvas');
          canvas.width = 32;
          canvas.height = 32;
          ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return tagged;
        }
        ctx.clearRect(0, 0, 32, 32);
        ctx.drawImage(img, 0, 0, 32, 32);
        const data = ctx.getImageData(0, 0, 32, 32).data;
        if (isMonochromeDarkLogoPixels(data)) {
          img.setAttribute(MONO_LOGO_ATTR, '1');
          tagged++;
        }
      } catch {
        // Cross-origin image without CORS headers; keep standard counter-invert safely.
      }
    }

    return tagged;
  }

  const api = {
    STYLE_ID,
    ROOT_ATTR,
    FILL_ATTR,
    BG_ATTR,
    MONO_LOGO_ATTR,
    INVERT_AMOUNT,
    buildRootFilter,
    buildMediaFilter,
    buildThemeCss,
    buildShadowMediaCss,
    applyTheme,
    updateThemeCss,
    ensureStyleInHead,
    removeTheme,
    syncThemeColorMeta,
    patchShadowDomMedia,
    extractUrlTokens,
    isRasterBackgroundUrl,
    isNonRepeatingOrCover,
    markRasterBackgrounds,
    isMonochromeDarkLogoPixels,
    markMonochromeLogos,
  };

  root.AutoDarkTheme = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
