/**
 * AutoDark Dynamic Theme Engine.
 * Rewrites light surfaces, dark text, light borders, gradients, and monochrome icons
 * onto a neutral obsidian palette while preserving dark headers/navbars, saturated accents,
 * photos, videos, SVGs, QR codes, emojis, and native font rendering.
 *
 * Dual-mode: pure CSS/filter builders run in Node.js tests; DOM engine runs in content scripts.
 */
(function initAutoDarkTheme(root) {
  'use strict';

  const colorApi =
    (typeof module !== 'undefined' && module.exports && typeof require === 'function'
      ? require('../core/color.js')
      : root.AutoDarkColor);

  const paletteApi =
    (typeof module !== 'undefined' && module.exports && typeof require === 'function'
      ? require('../core/palette.js')
      : root.AutoDarkPalette);

  const STYLE_ID = 'autodark-theme-style';
  const DYNAMIC_STYLE_ID = 'autodark-dynamic-rules';
  const PDF_OVERLAY_ID = 'autodark-pdf-overlay';
  const PDF_SVG_ID = 'autodark-pdf-svg';
  const PDF_FILTER_ID = 'autodark-pdf-filter';
  const PDF_ROOT_ATTR = 'data-autodark-pdf';
  const PDF_TOOLBAR_HEIGHT_PX = 56;
  const PDF_INVERT_AMOUNT = 0.92;
  // Matches Chrome's native PDF margin/sidebar (#28292a) and page drop-shadow ramp (rgb 29..38).
  const PDF_MARGIN_MIN = 22;
  const PDF_MARGIN_MAX = 58;
  const PDF_MARGIN_DARK_HEX = '#28292a';
  const ROOT_ATTR = 'data-autodark';
  const FILL_ATTR = 'data-autodark-fill';
  const READY_ATTR = 'data-autodark-ready';
  const FREEZE_ATTR = 'data-autodark-freeze';
  const MONO_LOGO_ATTR = 'data-autodark-mono-logo';
  const DARK_LOGO_ATTR = 'data-autodark-dark-logo';
  const SHADOW_STYLE_ATTR = 'data-autodark-shadow';
  const META_CREATED_ATTR = 'data-autodark-meta';
  const META_ORIG_ATTR = 'data-autodark-orig-color';

  const AD_BG = 'data-ad-bg';
  const AD_FG = 'data-ad-fg';
  const AD_BI = 'data-ad-bi';
  const AD_BD = 'data-ad-bd';
  const AD_BDT = 'data-ad-bdt';
  const AD_BDR = 'data-ad-bdr';
  const AD_BDB = 'data-ad-bdb';
  const AD_BDL = 'data-ad-bdl';
  const AD_OL = 'data-ad-ol';
  const AD_BS = 'data-ad-bs';
  const AD_FILL = 'data-ad-fill';
  const AD_STROKE = 'data-ad-stroke';
  const AD_BF = 'data-ad-bf';
  const AD_AF = 'data-ad-af';
  const AD_BFC = 'data-ad-bfc';
  const AD_AFC = 'data-ad-afc';
  const AD_BF_BI = 'data-ad-bf-bi';
  const AD_AF_BI = 'data-ad-af-bi';
  const AD_BF_BS = 'data-ad-bf-bs';
  const AD_AF_BS = 'data-ad-af-bs';
  const AD_FLT = 'data-ad-flt';
  const AD_BF_FLT = 'data-ad-bf-flt';
  const AD_AF_FLT = 'data-ad-af-flt';
  const AD_PH = 'data-ad-ph';

  const DARK_ICON_FILTER = 'invert(0.88) brightness(1.08)';
  const BLACK_ICON_URL_RE = /(?:_|\/|-)(?:black|gm_grey|grey[5-9]00|gray[5-9]00|nv[5-9]00|n[6-9]00)(?:_|-|\.)/i;
  const COLORED_ICON_URL_RE = /white|yellow|gold|red|blue|green|orange|purple|pink|color|goog/i;

  // Boost dynamic rule specificity by (3,0,0) so #id rules with !important (e.g. #gb, #yDmH0d)
  // cannot pin light surfaces behind AutoDark's darkened text and icons.
  const HIGH_SPEC = ':not(#_autodark_1):not(#_autodark_2):not(#_autodark_3)';

  const ALL_AD_ATTRS = [
    AD_BG, AD_FG, AD_BI, AD_BD, AD_BDT, AD_BDR, AD_BDB, AD_BDL,
    AD_OL, AD_BS, AD_FILL, AD_STROKE, AD_BF, AD_AF, AD_BFC, AD_AFC,
    AD_BF_BI, AD_AF_BI, AD_BF_BS, AD_AF_BS, AD_FLT, AD_BF_FLT, AD_AF_FLT, AD_PH, MONO_LOGO_ATTR, DARK_LOGO_ATTR,
  ];

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'META', 'LINK', 'TITLE', 'HEAD', 'NOSCRIPT', 'BR', 'WBR', 'TEMPLATE',
  ]);
  const MEDIA_TAGS = new Set(['IMG', 'VIDEO', 'PICTURE', 'CANVAS', 'OBJECT', 'EMBED', 'IFRAME']);
  const INTERACTIVE_TAGS = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA']);
  const SMALL_ACCENT_CLASS_RE = /\b(?:badge|btn|button|pill|chip|tag|swatch|label|alert-dot|notif|count|avatar)\b/i;

  const MAX_INITIAL_ELEMENTS = 4000;
  const MAX_TOTAL_INITIAL_ELEMENTS = 25000;
  const MAX_EXTRA_ELEMENTS = 2000;
  const OBSIDIAN_BASE = { r: 19, g: 21, b: 25, a: 1 }; // #131519

  const ruleRegistry = new Map();
  const shadowRoots = new Set();
  const scannedLogoNodes = new WeakSet();
  const effectiveBgMap = new WeakMap();
  const surfaceAnchorMap = new WeakMap();
  const anchoredCardSet = new WeakSet();
  const preservedBrightSet = new WeakSet();
  const processedSheets = new WeakSet();
  const inlineOverrides = new Map();
  let onShadowRootDiscovered = null;

  let dynamicRulesCss = '';
  let sheetMirrorCss = '';
  let metaObserverSuppress = false;
  let sharedShadowSheet = null;
  let lastRulesVersion = 0;
  let rulesVersion = 0;

  function tokenFromCssValue(value) {
    let h = 2166136261;
    for (let i = 0; i < value.length; i++) {
      h ^= value.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function buildRootFilter(settings = {}) {
    const brightness = Number.isFinite(Number(settings.brightness)) ? Number(settings.brightness) : 100;
    const contrast = Number.isFinite(Number(settings.contrast)) ? Number(settings.contrast) : 100;
    const warmth = Number.isFinite(Number(settings.warmth)) ? Number(settings.warmth) : 0;

    const parts = [];
    if (brightness !== 100) parts.push(`brightness(${brightness}%)`);
    if (contrast !== 100) parts.push(`contrast(${contrast}%)`);
    if (warmth > 0) parts.push(`sepia(${warmth}%)`);
    return parts.length > 0 ? parts.join(' ') : 'none';
  }

  function buildThemeCss(settings = {}) {
    const tuningFilter = buildRootFilter(settings);
    const filterRule = tuningFilter !== 'none' ? `\n    filter: ${tuningFilter} !important;` : '';

    return `/* AutoDark Dynamic Theme — preserves dark headers, accents, media, and native text */
@media screen {
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) {
    color-scheme: dark !important;
    min-height: 100%;${filterRule}
  }

  :where(html[${ROOT_ATTR}="on"]:not(:has(:fullscreen))) {
    background-color: #131519;
    color: #e4e7ed;
  }

  html[${ROOT_ATTR}="on"][${FILL_ATTR}="1"]:not(:has(:fullscreen)) {
    background-color: #131519 !important;
  }

  html[${ROOT_ATTR}="on"]:not([${READY_ATTR}]):not(:has(:fullscreen)) body {
    background-color: #131519 !important;
    color: #e4e7ed !important;
  }

  :where(html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) body) {
    color: #e4e7ed;
  }

  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) :is(input, textarea, select, button) {
    color-scheme: dark;
  }

  :where(html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) :is(input, textarea, select)) {
    background-color: #1b1e25;
    color: #e4e7ed;
    border-color: #323742;
  }

  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) ::selection {
    background-color: rgba(94, 106, 210, 0.42) !important;
    color: #f4f6fb !important;
  }

  /* Lift dark monochrome transparent logos so they stay crisp on dark headers. */
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) img[${MONO_LOGO_ATTR}="1"] {
    filter: invert(0.92) brightness(1.06) !important;
  }

  /* Hue-preserving lift for dark tinted transparent brand logos (e.g. navy wordmarks on dark headers). */
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) img[${DARK_LOGO_ATTR}="1"] {
    filter: invert(0.92) hue-rotate(180deg) brightness(1.12) saturate(1.15) !important;
  }

  /* Ensure input/textarea placeholders remain clearly legible on darkened fields. */
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) :is(input, textarea)[${AD_PH}="1"]${HIGH_SPEC}::placeholder {
    color: #939ba8 !important;
    opacity: 1 !important;
  }

  /* Freeze CSS transitions while AutoDark samples or restores styles so pages never strobe or sample mid-transition colors. */
  html[${FREEZE_ATTR}="1"],
  html[${FREEZE_ATTR}="1"] *,
  html[${FREEZE_ATTR}="1"] *::before,
  html[${FREEZE_ATTR}="1"] *::after {
    transition: none !important;
  }

  /* Darken custom light scrollbars (e.g. Google Admin sidebars using ::-webkit-scrollbar). */
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)),
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) * {
    scrollbar-color: #3f4552 #14161b !important;
  }
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen))${HIGH_SPEC}::-webkit-scrollbar,
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) *${HIGH_SPEC}::-webkit-scrollbar {
    background-color: #14161b !important;
  }
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen))${HIGH_SPEC}::-webkit-scrollbar-track,
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) *${HIGH_SPEC}::-webkit-scrollbar-track {
    background-color: #14161b !important;
    box-shadow: none !important;
  }
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen))${HIGH_SPEC}::-webkit-scrollbar-thumb,
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) *${HIGH_SPEC}::-webkit-scrollbar-thumb {
    background-color: #3f4552 !important;
    border-color: #14161b !important;
  }
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen))${HIGH_SPEC}::-webkit-scrollbar-thumb:hover,
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) *${HIGH_SPEC}::-webkit-scrollbar-thumb:hover {
    background-color: #545c6c !important;
  }
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen))${HIGH_SPEC}::-webkit-scrollbar-corner,
  html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) *${HIGH_SPEC}::-webkit-scrollbar-corner {
    background-color: #14161b !important;
  }
}

@media print {
  html[${ROOT_ATTR}="on"] {
    filter: none !important;
    color-scheme: light !important;
    background-color: transparent !important;
  }
  html[${ROOT_ATTR}="on"] [${MONO_LOGO_ATTR}="1"],
  html[${ROOT_ATTR}="on"] [${DARK_LOGO_ATTR}="1"] {
    filter: none !important;
  }
}
`;
  }

  function registerRule(attr, token, property, value, pseudo = '') {
    const key = `${attr}:${token}:${pseudo}`;
    if (ruleRegistry.has(key)) return false;
    const rootSel = `html[${ROOT_ATTR}="on"]:not(:has(:fullscreen))`;
    const selector = attr === AD_BG || attr === AD_BI
      ? `${rootSel}[${attr}="${token}"]${HIGH_SPEC}${pseudo},${rootSel} [${attr}="${token}"]${HIGH_SPEC}${pseudo}`
      : `${rootSel} [${attr}="${token}"]${HIGH_SPEC}${pseudo}`;
    ruleRegistry.set(key, `${selector}{${property}:${value} !important;}`);
    return true;
  }

  function buildDynamicRulesText() {
    const parts = [];
    for (const rule of ruleRegistry.values()) parts.push(rule);
    if (sheetMirrorCss) parts.push(sheetMirrorCss);
    return `@media screen {\n${parts.join('\n')}\n}\n`;
  }

  function buildShadowRulesText() {
    const parts = [];
    for (const [, rule] of ruleRegistry.entries()) {
      // :host-context() only accepts a compound selector (no :not(:has(...))), so replace all occurrences cleanly.
      const shadowRule = rule.replaceAll(
        `html[${ROOT_ATTR}="on"]:not(:has(:fullscreen))`,
        `:host-context(html[${ROOT_ATTR}="on"])`,
      );
      if (shadowRule) parts.push(shadowRule);
    }
    parts.push(
      `:host-context(html[${ROOT_ATTR}="on"]) :is(input, textarea, select, button){color-scheme:dark;}`,
      `:host-context(html[${ROOT_ATTR}="on"]) :is(input, textarea)[${AD_PH}="1"]${HIGH_SPEC}::placeholder{color:#939ba8 !important;opacity:1 !important;}`,
      `:host-context(html[${ROOT_ATTR}="on"]) img[${MONO_LOGO_ATTR}="1"]${HIGH_SPEC}{filter:invert(0.92) brightness(1.06) !important;}`,
      `:host-context(html[${ROOT_ATTR}="on"]) img[${DARK_LOGO_ATTR}="1"]${HIGH_SPEC}{filter:invert(0.92) hue-rotate(180deg) brightness(1.12) saturate(1.15) !important;}`,
      `:host-context(html[${ROOT_ATTR}="on"]) *{scrollbar-color:#3f4552 #14161b !important;}`,
      `:host-context(html[${ROOT_ATTR}="on"]) *${HIGH_SPEC}::-webkit-scrollbar-track{background-color:#14161b !important;box-shadow:none !important;}`,
      `:host-context(html[${ROOT_ATTR}="on"]) *${HIGH_SPEC}::-webkit-scrollbar-thumb{background-color:#3f4552 !important;border-color:#14161b !important;}`,
      `:host-context(html[${FREEZE_ATTR}="1"]) *,:host-context(html[${FREEZE_ATTR}="1"]) *::before,:host-context(html[${FREEZE_ATTR}="1"]) *::after{transition:none !important;}`,
    );
    return `@media screen {\n${parts.join('\n')}\n}\n`;
  }

  function ensureStyleEl(doc, id) {
    let style = doc.getElementById(id);
    if (!style) {
      style = doc.createElement('style');
      style.id = id;
      style.setAttribute('data-autodark-injected', '1');
      const mount = doc.head || doc.documentElement;
      if (mount) mount.appendChild(style);
    } else if (doc.head && style.parentNode === doc.documentElement) {
      doc.head.appendChild(style);
    }
    return style;
  }

  function ensureStyleInHead(doc) {
    if (!doc.head) return;
    for (const id of [STYLE_ID, DYNAMIC_STYLE_ID]) {
      const style = doc.getElementById(id);
      if (style && style.parentNode !== doc.head) {
        doc.head.appendChild(style);
      }
    }
  }

  function flushDynamicStylesheet(doc, force = false) {
    if (!force && rulesVersion === lastRulesVersion) return;
    const style = ensureStyleEl(doc, DYNAMIC_STYLE_ID);
    dynamicRulesCss = buildDynamicRulesText();
    if (style.textContent !== dynamicRulesCss) {
      style.textContent = dynamicRulesCss;
    }
    lastRulesVersion = rulesVersion;

    if (shadowRoots.size > 0) {
      const shadowCss = buildShadowRulesText();
      for (const sr of shadowRoots) {
        try {
          if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in sr) {
            if (!sharedShadowSheet) sharedShadowSheet = new CSSStyleSheet();
            sharedShadowSheet.replaceSync(shadowCss);
            if (!sr.adoptedStyleSheets.includes(sharedShadowSheet)) {
              sr.adoptedStyleSheets = [...sr.adoptedStyleSheets, sharedShadowSheet];
            }
          } else {
            let s = sr.querySelector && sr.querySelector(`style[${SHADOW_STYLE_ATTR}="1"]`);
            if (!s && doc.createElement) {
              s = doc.createElement('style');
              s.setAttribute(SHADOW_STYLE_ATTR, '1');
              sr.appendChild(s);
            }
            if (s && s.textContent !== shadowCss) s.textContent = shadowCss;
          }
        } catch {
          // Detached or restricted shadow root.
        }
      }
    }
  }

  function applyTheme(doc, settings, { fillRootBg = false } = {}) {
    const html = doc.documentElement;
    if (!html) return false;

    const style = ensureStyleEl(doc, STYLE_ID);
    const css = buildThemeCss(settings);
    if (style.textContent !== css) {
      style.textContent = css;
    }

    ensureStyleEl(doc, DYNAMIC_STYLE_ID);
    html.setAttribute(ROOT_ATTR, 'on');
    if (fillRootBg) html.setAttribute(FILL_ATTR, '1');
    else html.removeAttribute(FILL_ATTR);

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

  /**
   * Marks the document as evaluated so the pre-paint anti-flash veil lifts atomically.
   * Freezes CSS transitions across the reveal flush so pages never animate from a veiled state.
   */
  function setReadyState(doc, value) {
    const html = doc && doc.documentElement;
    if (!html) return;
    const nextVal = value ? String(value) : 'ready';
    if (!html.hasAttribute(READY_ATTR)) {
      const hadFreeze = html.hasAttribute(FREEZE_ATTR);
      if (!hadFreeze) html.setAttribute(FREEZE_ATTR, '1');
      html.setAttribute(READY_ATTR, nextVal);
      if (doc.body && doc.defaultView && typeof doc.defaultView.getComputedStyle === 'function') {
        void doc.defaultView.getComputedStyle(doc.body).opacity;
      }
      if (!hadFreeze) html.removeAttribute(FREEZE_ATTR);
    } else if (html.getAttribute(READY_ATTR) !== nextVal) {
      html.setAttribute(READY_ATTR, nextVal);
    }
  }

  function clearShadowStyles() {
    for (const sr of shadowRoots) {
      try {
        if (sharedShadowSheet && Array.isArray(sr.adoptedStyleSheets)) {
          sr.adoptedStyleSheets = sr.adoptedStyleSheets.filter((s) => s !== sharedShadowSheet);
        }
        const s = sr.querySelector && sr.querySelector(`style[${SHADOW_STYLE_ATTR}="1"]`);
        if (s && s.parentNode) s.parentNode.removeChild(s);
        if (typeof sr.querySelectorAll === 'function') {
          for (const attr of ALL_AD_ATTRS) {
            for (const el of sr.querySelectorAll(`[${attr}]`)) el.removeAttribute(attr);
          }
        }
      } catch {
        // Detached shadow root.
      }
    }
    shadowRoots.clear();
  }

  /**
   * Builds an SVG filter that preserves Chrome's dark PDF margins/sidebar/scrollbar track
   * (neutral RGB in [34..58], e.g. #282828/#323639) as dark charcoal while applying smooth
   * hue-preserving inversion (invert(0.92) + hue-rotate(180deg)) to the PDF pages.
   */
  function buildPdfSvgFilterMarkup() {
    const slope = Number((1 - 2 * PDF_INVERT_AMOUNT).toFixed(4)); // -0.84
    const intercept = PDF_INVERT_AMOUNT; // 0.92
    const maskTable = Array.from(
      { length: 256 },
      (_, i) => (i >= PDF_MARGIN_MIN && i <= PDF_MARGIN_MAX ? '1' : '0'),
    ).join(' ');

    return `<defs>
  <filter id="${PDF_FILTER_ID}" color-interpolation-filters="sRGB" x="0%" y="0%" width="100%" height="100%">
    <feComponentTransfer in="SourceGraphic" result="chMask">
      <feFuncR type="table" tableValues="${maskTable}"/>
      <feFuncG type="table" tableValues="${maskTable}"/>
      <feFuncB type="table" tableValues="${maskTable}"/>
      <feFuncA type="identity"/>
    </feComponentTransfer>
    <feColorMatrix in="chMask" type="matrix"
      values="0 0 0 0 0
              0 0 0 0 0
              0 0 0 0 0
              0.334 0.334 0.334 0 0" result="avgMask"/>
    <feComponentTransfer in="avgMask" result="marginAlpha">
      <feFuncA type="discrete" tableValues="0 0 0 0 0 0 0 0 0 1"/>
    </feComponentTransfer>
    <feFlood flood-color="${PDF_MARGIN_DARK_HEX}" flood-opacity="1" result="darkMarginColor"/>
    <feComposite in="darkMarginColor" in2="marginAlpha" operator="in" result="darkMargin"/>
    <feComponentTransfer in="SourceGraphic" result="inv">
      <feFuncR type="linear" slope="${slope}" intercept="${intercept}"/>
      <feFuncG type="linear" slope="${slope}" intercept="${intercept}"/>
      <feFuncB type="linear" slope="${slope}" intercept="${intercept}"/>
    </feComponentTransfer>
    <feColorMatrix in="inv" type="hueRotate" values="180" result="darkPage"/>
    <feMerge>
      <feMergeNode in="darkPage"/>
      <feMergeNode in="darkMargin"/>
    </feMerge>
  </filter>
</defs>`;
  }

  function buildPdfFilter(settings = {}) {
    const tuning = buildRootFilter(settings);
    const base = `url(#${PDF_FILTER_ID})`;
    return tuning !== 'none' ? `${base} ${tuning}` : base;
  }

  function buildPdfCss(settings = {}) {
    const pdfFilter = buildPdfFilter(settings);
    return `/* AutoDark PDF Viewer — darkens pages while keeping toolbar, margins, and hues natural */
@media screen {
  html[${PDF_ROOT_ATTR}="on"]:not(:has(:fullscreen)) #${PDF_OVERLAY_ID} {
    position: fixed !important;
    inset: ${PDF_TOOLBAR_HEIGHT_PX}px 0 0 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    border: 0 !important;
    background: transparent !important;
    pointer-events: none !important;
    z-index: 2147483647 !important;
    backdrop-filter: ${pdfFilter} !important;
  }
}

@media print {
  #${PDF_OVERLAY_ID} {
    display: none !important;
  }
}
`;
  }

  function applyPdfTheme(doc, settings) {
    const html = doc.documentElement;
    if (!html) return false;

    const mount = doc.body || html;

    let svg = doc.getElementById(PDF_SVG_ID);
    if (!svg && typeof doc.createElementNS === 'function') {
      svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.id = PDF_SVG_ID;
      svg.setAttribute('width', '0');
      svg.setAttribute('height', '0');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('data-autodark-injected', '1');
      svg.style.cssText = 'position:fixed;width:0;height:0;overflow:hidden;pointer-events:none;';
      svg.innerHTML = buildPdfSvgFilterMarkup();
      mount.appendChild(svg);
    } else if (svg && doc.body && svg.parentNode !== doc.body) {
      doc.body.appendChild(svg);
    }

    const style = ensureStyleEl(doc, STYLE_ID);
    const css = buildPdfCss(settings);
    if (style.textContent !== css) {
      style.textContent = css;
    }

    let overlay = doc.getElementById(PDF_OVERLAY_ID);
    if (!overlay) {
      overlay = doc.createElement('div');
      overlay.id = PDF_OVERLAY_ID;
      overlay.setAttribute('data-autodark-injected', '1');
      overlay.setAttribute('aria-hidden', 'true');
      mount.appendChild(overlay);
    } else if (doc.body && overlay.parentNode !== doc.body) {
      doc.body.appendChild(overlay);
    }

    html.setAttribute(PDF_ROOT_ATTR, 'on');
    return true;
  }

  function updatePdfTheme(doc, settings) {
    const style = doc.getElementById(STYLE_ID);
    if (!style) return;
    const css = buildPdfCss(settings);
    if (style.textContent !== css) {
      style.textContent = css;
    }
  }

  function removePdfTheme(doc) {
    const html = doc.documentElement;
    if (html) html.removeAttribute(PDF_ROOT_ATTR);

    for (const id of [PDF_OVERLAY_ID, PDF_SVG_ID, STYLE_ID]) {
      const node = doc.getElementById(id);
      if (node && node.parentNode) node.parentNode.removeChild(node);
    }
  }

  function restoreInlineOverride(el, prop = null) {
    const saved = inlineOverrides.get(el);
    if (!saved) return;
    if (prop !== null) {
      const entry = saved.get(prop);
      if (!entry) return;
      try {
        if (entry.value) el.style.setProperty(prop, entry.value, entry.priority);
        else el.style.removeProperty(prop);
      } catch {
        // Detached or read-only style node.
      }
      saved.delete(prop);
      if (saved.size === 0) inlineOverrides.delete(el);
      return;
    }
    for (const [p, entry] of saved.entries()) {
      try {
        if (entry.value) el.style.setProperty(p, entry.value, entry.priority);
        else el.style.removeProperty(p);
      } catch {
        // Detached or read-only style node.
      }
    }
    inlineOverrides.delete(el);
  }

  function clearAllInlineOverrides() {
    for (const el of Array.from(inlineOverrides.keys())) {
      restoreInlineOverride(el);
    }
  }

  function removeTheme(doc) {
    removePdfTheme(doc);
    const html = doc.documentElement;
    if (html) {
      html.removeAttribute(ROOT_ATTR);
      html.removeAttribute(FILL_ATTR);
      html.removeAttribute(FREEZE_ATTR);
    }

    for (const id of [STYLE_ID, DYNAMIC_STYLE_ID]) {
      const style = doc.getElementById(id);
      if (style && style.parentNode) style.parentNode.removeChild(style);
    }

    clearAllInlineOverrides();

    if (typeof doc.querySelectorAll === 'function') {
      for (const attr of ALL_AD_ATTRS) {
        for (const el of doc.querySelectorAll(`[${attr}]`)) {
          el.removeAttribute(attr);
        }
      }
    }

    clearShadowStyles();
    syncThemeColorMeta(doc, false);
  }

  function syncThemeColorMeta(doc, enable) {
    if (!doc || !doc.head || metaObserverSuppress) return;
    metaObserverSuppress = true;
    try {
      const metas = doc.querySelectorAll('meta[name="theme-color"]');
      if (enable) {
        if (metas.length === 0) {
          const meta = doc.createElement('meta');
          meta.setAttribute('name', 'theme-color');
          meta.setAttribute('content', '#131519');
          meta.setAttribute(META_CREATED_ATTR, '1');
          doc.head.appendChild(meta);
        } else {
          for (const meta of metas) {
            if (meta.hasAttribute(META_CREATED_ATTR)) continue;
            if (!meta.hasAttribute(META_ORIG_ATTR)) {
              meta.setAttribute(META_ORIG_ATTR, meta.getAttribute('content') || '');
            }
            const parsed = colorApi.parseColor(meta.getAttribute(META_ORIG_ATTR));
            const darkened = parsed ? colorApi.darkenThemeColor(parsed, 0.92) : '#131519';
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
            meta.setAttribute('content', meta.getAttribute(META_ORIG_ATTR));
            meta.removeAttribute(META_ORIG_ATTR);
          }
        }
      }
    } finally {
      metaObserverSuppress = false;
    }
  }

  function hasSmallAccentHint(el, rect) {
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    const cls = typeof el.className === 'string' ? el.className : '';
    const role = el.getAttribute ? (el.getAttribute('role') || '') : '';
    const isTinyChip = rect.width > 0 && rect.height > 0 && rect.width <= 120 && rect.height <= 48;
    const isCompactButton =
      (INTERACTIVE_TAGS.has(tag) || role === 'button' || SMALL_ACCENT_CLASS_RE.test(cls)) &&
      rect.width > 0 &&
      rect.height > 0 &&
      rect.width <= 340 &&
      rect.height <= 90;
    return isTinyChip || isCompactButton;
  }

  function isRasterUrlBg(bgImage) {
    if (!bgImage || !bgImage.includes('url(')) return false;
    const lower = bgImage.toLowerCase();
    return !lower.includes('data:image/svg+xml') && !/\.svg(?:[?#"' )]|$)/i.test(lower);
  }

  function isUrlMaskImage(style) {
    if (!style) return false;
    const mask = style.maskImage || style.webkitMaskImage || '';
    if (!mask || mask === 'none') return false;
    return /url\(/i.test(mask);
  }

  /**
   * Lifts monochrome dark inline data:image/svg+xml icon backgrounds (e.g. menu arrows)
   * onto a readable light shade when rendered on a dark surface. Leaves colorful or light SVGs untouched.
   */
  function liftDarkSvgDataUrl(bgImage, liftedHex = '#d4d8e0') {
    if (!bgImage || typeof bgImage !== 'string' || !/data:image\/svg\+xml/i.test(bgImage)) return null;
    const urlRe = /url\(\s*(?:"(data:image\/svg\+xml[^"]*)"|'(data:image\/svg\+xml[^']*)'|(data:image\/svg\+xml[^)\s]+))\s*\)/gi;
    let changed = false;

    const rewritten = bgImage.replace(urlRe, (fullMatch, dqUrl, sqUrl, bareUrl) => {
      const dataUrl = dqUrl || sqUrl || bareUrl;
      if (!dataUrl) return fullMatch;
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) return fullMatch;
      const meta = dataUrl.slice(0, commaIdx);
      const payload = dataUrl.slice(commaIdx + 1);
      let svgText;
      try {
        if (/;base64/i.test(meta) && typeof atob === 'function') {
          svgText = atob(payload);
        } else {
          svgText = decodeURIComponent(payload);
        }
      } catch {
        if (/<svg\b/i.test(payload)) svgText = payload;
        else return fullMatch;
      }
      if (!/<svg\b/i.test(svgText)) return fullMatch;

      const colorAttrRe = /((?:fill|stroke)\s*[:=]\s*['"]?)((?:rgba?|hsla?|hwb|oklch|oklab|color)\([^)]*\)|[^'";\s)}>]+)(['"]?)/gi;
      let sawColor = false;
      let abort = false;
      const updated = svgText.replace(colorAttrRe, (m, prefix, rawVal, suffix) => {
        const lower = rawVal.trim().toLowerCase();
        if (lower === 'none' || lower === 'transparent' || lower === 'currentcolor' || lower === 'inherit') {
          return m;
        }
        const parsed = colorApi.parseColor(rawVal);
        if (!parsed) {
          abort = true;
          return m;
        }
        const { s, l } = paletteApi.rgbToHsl(parsed);
        if (s >= 0.22 || l >= 0.56) {
          abort = true;
          return m;
        }
        sawColor = true;
        return `${prefix}${liftedHex}${suffix}`;
      });
      if (abort) return fullMatch;

      let finalSvg = updated;
      if (!sawColor) {
        // Default SVG fill is solid black when no fill/stroke is explicitly specified.
        finalSvg = svgText.replace(/<svg\b([^>]*)>/i, `<svg$1 fill="${liftedHex}">`);
        if (finalSvg === svgText) return fullMatch;
      }
      changed = true;
      return `url("data:image/svg+xml,${encodeURIComponent(finalSvg)}")`;
    });

    return changed ? rewritten : null;
  }

  /**
   * Darkens light neutral stops inside large data:image/svg+xml backgrounds
   * (e.g. ambient SVG gradient banners). Leaves colorful or small icons untouched.
   */
  function darkenLightSvgDataUrl(bgImage) {
    if (!bgImage || typeof bgImage !== 'string' || !/data:image\/svg\+xml/i.test(bgImage)) return null;
    const urlRe = /url\(\s*(?:"(data:image\/svg\+xml[^"]*)"|'(data:image\/svg\+xml[^']*)'|(data:image\/svg\+xml[^)\s]+))\s*\)/gi;
    let changed = false;

    const rewritten = bgImage.replace(urlRe, (fullMatch, dqUrl, sqUrl, bareUrl) => {
      const dataUrl = dqUrl || sqUrl || bareUrl;
      if (!dataUrl) return fullMatch;
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) return fullMatch;
      const meta = dataUrl.slice(0, commaIdx);
      const payload = dataUrl.slice(commaIdx + 1);
      let svgText;
      try {
        if (/;base64/i.test(meta) && typeof atob === 'function') {
          svgText = atob(payload);
        } else {
          svgText = decodeURIComponent(payload);
        }
      } catch {
        if (/<svg\b/i.test(payload)) svgText = payload;
        else return fullMatch;
      }
      if (!/<svg\b/i.test(svgText) || !/(?:linearGradient|radialGradient|stop-color)/i.test(svgText)) {
        return fullMatch;
      }

      const stopRe = /((?:stop-color|fill)\s*[:=]\s*['"]?)((?:rgba?|hsla?|hwb|oklch|oklab|color)\([^)]*\)|[^'";\s)}>]+)(['"]?)/gi;
      let sawDarkened = false;
      let abort = false;
      const updated = svgText.replace(stopRe, (m, prefix, rawVal, suffix) => {
        const lower = rawVal.trim().toLowerCase();
        if (lower === 'none' || lower === 'transparent' || lower === 'currentcolor' || lower === 'inherit' || lower.startsWith('url(')) {
          return m;
        }
        const parsed = colorApi.parseColor(rawVal);
        if (!parsed) return m;
        const { s } = paletteApi.rgbToHsl(parsed);
        if (s >= 0.25) {
          abort = true;
          return m;
        }
        const dark = paletteApi.transformBackground(parsed, { isSmallInteractive: false });
        if (!dark) return m;
        sawDarkened = true;
        return `${prefix}${dark}${suffix}`;
      });
      if (abort || !sawDarkened) return fullMatch;
      changed = true;
      return `url("data:image/svg+xml,${encodeURIComponent(updated)}")`;
    });

    return changed ? rewritten : null;
  }

  function isInsideQrCode(el) {
    let curr = el;
    for (let i = 0; i < 3 && curr; i++) {
      const meta = `${curr.id || ''} ${typeof curr.className === 'string' ? curr.className : ''} ${curr.getAttribute?.('aria-label') || ''}`;
      if (/qr[-_ ]?code|qrcode|barcode|totp/i.test(meta)) return true;
      curr = curr.parentElement;
    }
    return false;
  }

  function getParentOrHost(el) {
    if (!el) return null;
    if (el.parentElement) return el.parentElement;
    if (typeof el.getRootNode === 'function') {
      const rootNode = el.getRootNode();
      if (rootNode && rootNode.host) return rootNode.host;
    }
    return null;
  }

  function isBlackIconUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return BLACK_ICON_URL_RE.test(url) && !COLORED_ICON_URL_RE.test(url);
  }

  function isBlackIconBgImage(bgImage) {
    if (!bgImage || typeof bgImage !== 'string' || !bgImage.includes('url(')) return false;
    const match = bgImage.match(/url\(\s*['"]?([^)'"]+)['"]?\s*\)/i);
    if (!match) return false;
    const url = match[1];
    if (url.startsWith('data:')) return false;
    return isBlackIconUrl(url);
  }

  function getEffectiveParentBg(el) {
    let curr = getParentOrHost(el);
    let steps = 0;
    while (curr && steps < 40) {
      if (effectiveBgMap.has(curr)) return effectiveBgMap.get(curr);
      curr = getParentOrHost(curr);
      steps++;
    }
    return OBSIDIAN_BASE;
  }

  function getEffectiveParentAnchor(el) {
    let curr = getParentOrHost(el);
    let steps = 0;
    while (curr && steps < 40) {
      if (surfaceAnchorMap.has(curr)) return surfaceAnchorMap.get(curr);
      curr = getParentOrHost(curr);
      steps++;
    }
    return null;
  }

  function hasAnchoredAncestor(el) {
    let curr = getParentOrHost(el);
    let steps = 0;
    while (curr && steps < 40) {
      if (anchoredCardSet.has(curr)) return true;
      if (surfaceAnchorMap.has(curr) && surfaceAnchorMap.get(curr) === null) return false;
      curr = getParentOrHost(curr);
      steps++;
    }
    return false;
  }

  /**
   * Computes element color decisions in batch (read-only phase) and returns pending DOM writes.
   * Ensures zero forced synchronous reflow and preserves dark navbars/accents/badges cleanly.
   */
  function analyzeElement(el, win, writes, newRuleFlag) {
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    if (!tag || SKIP_TAGS.has(tag)) return;

    const style = win.getComputedStyle(el);
    if (style.display === 'none') return;

    const isSvgChild =
      tag === 'PATH' || tag === 'CIRCLE' || tag === 'RECT' || tag === 'POLYGON' ||
      tag === 'LINE' || tag === 'POLYLINE' || tag === 'ELLIPSE' || tag === 'G' || tag === 'USE';
    const isSvgRoot = tag === 'SVG';
    const isMedia = MEDIA_TAGS.has(tag);

    const parentEl = getParentOrHost(el);
    const parentBg = getEffectiveParentBg(el);
    const parentWasPreservedBright = Boolean(parentEl && preservedBrightSet.has(parentEl));
    let elBg = parentBg;
    let hasPhotoBg = false;

    const attrUpdates = [];
    const attrRemovals = [];
    const inlineUpdates = [];
    const inlineRemovals = [];

    function queueColorAttr(attr, property, darkValue, pseudo = '') {
      if (darkValue) {
        const token = tokenFromCssValue(darkValue);
        if (registerRule(attr, token, property, darkValue, pseudo)) {
          newRuleFlag.changed = true;
        }
        attrUpdates.push([attr, token]);
        // Only touch inline style when the element itself declares inline !important,
        // which beats even high-specificity stylesheet !important rules.
        if (!pseudo && el.style && el.style.getPropertyPriority(property) === 'important') {
          inlineUpdates.push([property, darkValue]);
        } else if (!pseudo && inlineOverrides.get(el)?.has(property)) {
          inlineRemovals.push(property);
        }
      } else {
        attrRemovals.push(attr);
        if (!pseudo && inlineOverrides.get(el)?.has(property)) {
          inlineRemovals.push(property);
        }
      }
    }

    if (!isMedia && !isSvgChild && !isSvgRoot) {
      const rect = el.getBoundingClientRect();
      const isSmallInteractive = hasSmallAccentHint(el, rect);

      const parentAnchor = getEffectiveParentAnchor(el);
      const insideAnchoredCard = hasAnchoredAncestor(el);
      const canHarmonize = Boolean(
        parentAnchor && ((!isSmallInteractive && rect.width >= 260 && rect.height >= 120) || insideAnchoredCard),
      );

      // Background color (including lifting dark monochrome CSS mask-image icons on dark surfaces)
      const isMaskIcon =
        isUrlMaskImage(style) &&
        !preservedBrightSet.has(el) &&
        colorApi.luminance(parentBg) < 0.35 &&
        rect.width > 0 && rect.height > 0 && rect.width <= 64 && rect.height <= 64;
      const parsedBg = colorApi.parseColor(style.backgroundColor);
      if (isMaskIcon && parsedBg && parsedBg.a >= 0.25) {
        const { s, l } = paletteApi.rgbToHsl(parsedBg);
        if (s < 0.22 && l < 0.56) {
          const liftedMask = paletteApi.transformText(parsedBg, parentBg) || '#d4d8e0';
          queueColorAttr(AD_BG, 'background-color', liftedMask);
        } else {
          attrRemovals.push(AD_BG);
        }
      } else if (parsedBg && parsedBg.a >= 0.05) {
        const darkBg = paletteApi.transformBackground(parsedBg, {
          isSmallInteractive,
          surfaceAnchor: canHarmonize ? parentAnchor : null,
        });
        if (darkBg) {
          queueColorAttr(AD_BG, 'background-color', darkBg);
          const darkParsed = colorApi.parseColor(darkBg);
          elBg = colorApi.composite(darkParsed, parentBg);
          if (canHarmonize) {
            surfaceAnchorMap.set(el, parentAnchor);
            anchoredCardSet.add(el);
          }
        } else {
          attrRemovals.push(AD_BG);
          elBg = colorApi.composite(parsedBg, parentBg);
          // Track preserved bright badges/chips so dark text inside stays dark.
          if (colorApi.luminance(elBg) > 0.38) {
            preservedBrightSet.add(el);
          } else if (parsedBg.a >= 0.85) {
            const hsl = paletteApi.rgbToHsl(elBg);
            if (hsl.s < 0.18 && hsl.l >= 0.14 && hsl.l <= 0.28) {
              surfaceAnchorMap.set(el, elBg);
            } else {
              surfaceAnchorMap.set(el, null);
            }
          }
        }
      } else {
        attrRemovals.push(AD_BG);
        if (parentWasPreservedBright) preservedBrightSet.add(el);
      }

      // Background gradient, large light SVG gradient backdrop, or small monochrome dark icon URL
      const bgImg = style.backgroundImage;
      if (bgImg && bgImg !== 'none') {
        const hasGradient = bgImg.includes('gradient(');
        const hasRasterUrl = isRasterUrlBg(bgImg);
        if (
          isBlackIconBgImage(bgImg) &&
          !preservedBrightSet.has(el) &&
          colorApi.luminance(elBg) < 0.35 &&
          el.children.length === 0 &&
          !(el.textContent || '').trim() &&
          rect.width > 0 && rect.height > 0 && rect.width <= 40 && rect.height <= 40 &&
          !(style.filter && style.filter.includes('invert('))
        ) {
          attrRemovals.push(AD_BI);
          queueColorAttr(AD_FLT, 'filter', DARK_ICON_FILTER);
        } else if (hasGradient) {
          const darkGrad = paletteApi.transformGradient(bgImg);
          if (darkGrad) {
            queueColorAttr(AD_BI, 'background-image', darkGrad);
            const stops = colorApi.extractGradientColors(darkGrad);
            const avg = colorApi.averageColors(stops);
            if (avg && avg.a >= 0.25) elBg = colorApi.composite(avg, elBg);
          } else {
            attrRemovals.push(AD_BI);
          }
          if (hasRasterUrl && (!parsedBg || parsedBg.a < 0.5)) {
            hasPhotoBg = true;
          }
          attrRemovals.push(AD_FLT);
        } else if (hasRasterUrl && (!parsedBg || parsedBg.a < 0.5)) {
          hasPhotoBg = true;
          attrRemovals.push(AD_BI, AD_FLT);
        } else if (
          /data:image\/svg\+xml/i.test(bgImg) &&
          !preservedBrightSet.has(el) &&
          colorApi.luminance(elBg) < 0.35 &&
          rect.width > 0 && rect.height > 0 && rect.width <= 64 && rect.height <= 64
        ) {
          const liftedSvgBg = liftDarkSvgDataUrl(bgImg, '#d4d8e0');
          if (liftedSvgBg) queueColorAttr(AD_BI, 'background-image', liftedSvgBg);
          else attrRemovals.push(AD_BI);
          attrRemovals.push(AD_FLT);
        } else if (/data:image\/svg\+xml/i.test(bgImg) && !preservedBrightSet.has(el)) {
          const darkSvgBg = darkenLightSvgDataUrl(bgImg);
          if (darkSvgBg) queueColorAttr(AD_BI, 'background-image', darkSvgBg);
          else attrRemovals.push(AD_BI);
          attrRemovals.push(AD_FLT);
        } else {
          attrRemovals.push(AD_BI, AD_FLT);
        }
      } else {
        attrRemovals.push(AD_BI, AD_FLT);
      }

      effectiveBgMap.set(el, elBg);

      // Text color (context-aware: skips white text on dark navbars and dark text on preserved bright badges!)
      if (!hasPhotoBg) {
        const parsedFg = colorApi.parseColor(style.color);
        if (parsedFg) {
          if (preservedBrightSet.has(el) && colorApi.luminance(parsedFg) < 0.35) {
            // Pin dark text explicitly if ancestor dark theme would otherwise override it.
            queueColorAttr(AD_FG, 'color', colorApi.rgbToHex(parsedFg));
          } else {
            const darkFg = paletteApi.transformText(parsedFg, elBg);
            queueColorAttr(AD_FG, 'color', darkFg);
          }
        }
      } else {
        attrRemovals.push(AD_FG);
      }

      // Readable ::placeholder on darkened <input> / <textarea> elements.
      if ((tag === 'INPUT' || tag === 'TEXTAREA') && !preservedBrightSet.has(el) && colorApi.luminance(elBg) < 0.38) {
        attrUpdates.push([AD_PH, '1']);
      } else if (tag === 'INPUT' || tag === 'TEXTAREA') {
        attrRemovals.push(AD_PH);
      }

      // Borders (only check sides with visible width & style)
      const bwT = parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none';
      const bwR = parseFloat(style.borderRightWidth) > 0 && style.borderRightStyle !== 'none';
      const bwB = parseFloat(style.borderBottomWidth) > 0 && style.borderBottomStyle !== 'none';
      const bwL = parseFloat(style.borderLeftWidth) > 0 && style.borderLeftStyle !== 'none';

      if (bwT || bwR || bwB || bwL) {
        const visibleColors = [];
        if (bwT) visibleColors.push(style.borderTopColor);
        if (bwR) visibleColors.push(style.borderRightColor);
        if (bwB) visibleColors.push(style.borderBottomColor);
        if (bwL) visibleColors.push(style.borderLeftColor);
        const sameColors = visibleColors.every((c) => c === visibleColors[0]);
        if (sameColors) {
          const darkBd = paletteApi.transformBorder(colorApi.parseColor(visibleColors[0]));
          queueColorAttr(AD_BD, 'border-color', darkBd);
          attrRemovals.push(AD_BDT, AD_BDR, AD_BDB, AD_BDL);
        } else {
          attrRemovals.push(AD_BD);
          queueColorAttr(AD_BDT, 'border-top-color', bwT ? paletteApi.transformBorder(colorApi.parseColor(style.borderTopColor)) : null);
          queueColorAttr(AD_BDR, 'border-right-color', bwR ? paletteApi.transformBorder(colorApi.parseColor(style.borderRightColor)) : null);
          queueColorAttr(AD_BDB, 'border-bottom-color', bwB ? paletteApi.transformBorder(colorApi.parseColor(style.borderBottomColor)) : null);
          queueColorAttr(AD_BDL, 'border-left-color', bwL ? paletteApi.transformBorder(colorApi.parseColor(style.borderLeftColor)) : null);
        }
      } else {
        attrRemovals.push(AD_BD, AD_BDT, AD_BDR, AD_BDB, AD_BDL);
      }

      // Outline
      if (parseFloat(style.outlineWidth) > 0 && style.outlineStyle !== 'none') {
        const darkOl = paletteApi.transformBorder(colorApi.parseColor(style.outlineColor));
        queueColorAttr(AD_OL, 'outline-color', darkOl);
      } else {
        attrRemovals.push(AD_OL);
      }

      // Box-shadow hairlines/rings (e.g. Material 3 / Drive inset 0 -1px 0 #dadce0 dividers)
      if (style.boxShadow && style.boxShadow !== 'none') {
        const darkBs = paletteApi.transformBoxShadow(style.boxShadow);
        queueColorAttr(AD_BS, 'box-shadow', darkBs);
      } else {
        attrRemovals.push(AD_BS);
      }

      // Pseudo-elements ::before / ::after backgrounds, gradients, box-shadows, icon filters & glyph colors
      for (const [pseudo, bgAttr, fgAttr, biAttr, bsAttr, fltAttr] of [
        ['::before', AD_BF, AD_BFC, AD_BF_BI, AD_BF_BS, AD_BF_FLT],
        ['::after', AD_AF, AD_AFC, AD_AF_BI, AD_AF_BS, AD_AF_FLT],
      ]) {
        const ps = win.getComputedStyle(el, pseudo);
        if (ps && ps.content && ps.content !== 'none' && ps.content !== 'normal') {
          const pBg = colorApi.parseColor(ps.backgroundColor);
          const isPseudoMaskIcon =
            isUrlMaskImage(ps) &&
            !preservedBrightSet.has(el) &&
            colorApi.luminance(elBg) < 0.35 &&
            !(parseFloat(ps.width) > 64 || parseFloat(ps.height) > 64);
          let darkPBg = null;
          if (isPseudoMaskIcon && pBg && pBg.a >= 0.25) {
            const { s, l } = paletteApi.rgbToHsl(pBg);
            if (s < 0.22 && l < 0.56) {
              darkPBg = paletteApi.transformText(pBg, elBg) || '#d4d8e0';
            }
          } else if (pBg && pBg.a >= 0.05) {
            darkPBg = paletteApi.transformBackground(pBg, { isSmallInteractive: true });
          }
          if (darkPBg) queueColorAttr(bgAttr, 'background-color', darkPBg, pseudo);
          else attrRemovals.push(bgAttr);

          let effectivePseudoBg = darkPBg
            ? colorApi.composite(colorApi.parseColor(darkPBg), elBg)
            : (pBg && pBg.a >= 0.05 ? colorApi.composite(pBg, elBg) : elBg);

          const pBi = ps.backgroundImage;
          let darkPBi = pBi && pBi !== 'none' && pBi.includes('gradient(')
            ? paletteApi.transformGradient(pBi)
            : null;
          if (darkPBi) {
            queueColorAttr(biAttr, 'background-image', darkPBi, pseudo);
            attrRemovals.push(fltAttr);
            const avg = colorApi.averageColors(colorApi.extractGradientColors(darkPBi));
            if (avg && avg.a >= 0.25) effectivePseudoBg = colorApi.composite(avg, effectivePseudoBg);
          } else if (
            pBi && /data:image\/svg\+xml/i.test(pBi) &&
            !preservedBrightSet.has(el) &&
            colorApi.luminance(effectivePseudoBg) < 0.35 &&
            !(parseFloat(ps.width) > 64 || parseFloat(ps.height) > 64)
          ) {
            darkPBi = liftDarkSvgDataUrl(pBi, '#d4d8e0');
            if (darkPBi) queueColorAttr(biAttr, 'background-image', darkPBi, pseudo);
            else attrRemovals.push(biAttr);
            attrRemovals.push(fltAttr);
          } else if (pBi && /data:image\/svg\+xml/i.test(pBi) && !preservedBrightSet.has(el)) {
            darkPBi = darkenLightSvgDataUrl(pBi);
            if (darkPBi) queueColorAttr(biAttr, 'background-image', darkPBi, pseudo);
            else attrRemovals.push(biAttr);
            attrRemovals.push(fltAttr);
          } else if (
            pBi && isBlackIconBgImage(pBi) &&
            !preservedBrightSet.has(el) &&
            colorApi.luminance(effectivePseudoBg) < 0.35 &&
            !(parseFloat(ps.width) > 40 || parseFloat(ps.height) > 40) &&
            !(ps.filter && ps.filter.includes('invert('))
          ) {
            attrRemovals.push(biAttr);
            queueColorAttr(fltAttr, 'filter', DARK_ICON_FILTER, pseudo);
          } else {
            attrRemovals.push(biAttr, fltAttr);
          }

          const pBs = ps.boxShadow && ps.boxShadow !== 'none' ? paletteApi.transformBoxShadow(ps.boxShadow) : null;
          if (pBs) queueColorAttr(bsAttr, 'box-shadow', pBs, pseudo);
          else attrRemovals.push(bsAttr);

          const pFg = colorApi.parseColor(ps.color);
          const darkPFg = pFg && !preservedBrightSet.has(el) ? paletteApi.transformText(pFg, effectivePseudoBg) : null;
          if (darkPFg) queueColorAttr(fgAttr, 'color', darkPFg, pseudo);
          else attrRemovals.push(fgAttr);
        } else {
          attrRemovals.push(bgAttr, fgAttr, biAttr, bsAttr, fltAttr);
        }
      }
    } else if ((isSvgChild || isSvgRoot) && !parentWasPreservedBright && !isInsideQrCode(el)) {
      effectiveBgMap.set(el, parentBg);
      // Lift monochrome dark/gray inline SVG icon paths & currentColor (for <use>/<symbol> sprites) on darkened surfaces.
      const parentIsDark = colorApi.luminance(parentBg) < 0.35;
      if (parentIsDark) {
        const svgColor = colorApi.parseColor(style.color);
        if (svgColor && svgColor.a >= 0.25) {
          const { s, l } = paletteApi.rgbToHsl(svgColor);
          if (s < 0.22 && l < 0.56) {
            const liftedColor = paletteApi.transformText(svgColor, parentBg) || '#d4d8e0';
            queueColorAttr(AD_FG, 'color', liftedColor);
          }
        }
        const fill = colorApi.parseColor(style.fill);
        if (fill && fill.a >= 0.25) {
          const { s, l } = paletteApi.rgbToHsl(fill);
          if (s < 0.22 && l < 0.56) {
            const lifted = paletteApi.transformText(fill, parentBg) || '#d4d8e0';
            queueColorAttr(AD_FILL, 'fill', lifted);
          }
        }
        const stroke = colorApi.parseColor(style.stroke);
        if (stroke && stroke.a >= 0.25 && parseFloat(style.strokeWidth) > 0) {
          const { s, l } = paletteApi.rgbToHsl(stroke);
          if (s < 0.22 && l < 0.56) {
            const lifted = paletteApi.transformText(stroke, parentBg) || '#d4d8e0';
            queueColorAttr(AD_STROKE, 'stroke', lifted);
          }
        }
      }
    }

    if (attrUpdates.length > 0 || attrRemovals.length > 0 || inlineUpdates.length > 0 || inlineRemovals.length > 0) {
      writes.push({ el, attrUpdates, attrRemovals, inlineUpdates, inlineRemovals });
    }
  }

  /**
   * Rewrites accessible same-origin stylesheet :hover / :focus / :active rules into our mirror sheet
   * so hovering light list items or buttons never flashes bright white.
   */
  function rewriteAccessibleStylesheets(doc) {
    if (!doc.styleSheets) return false;
    const interactivePseudoRe = /:(?:hover|focus|focus-visible|focus-within|active)\b/i;
    const collected = [];

    function walkRules(rules) {
      if (!rules) return;
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        if (!rule) continue;
        if (rule.cssRules) {
          walkRules(rule.cssRules);
          continue;
        }
        if (!rule.selectorText || !rule.style || !interactivePseudoRe.test(rule.selectorText)) continue;
        if (rule.selectorText.includes(ROOT_ATTR)) continue;

        const decls = [];
        const bgVal = rule.style.getPropertyValue('background-color');
        if (bgVal && !bgVal.includes('var(')) {
          const dark = paletteApi.transformBackground(colorApi.parseColor(bgVal), { isSmallInteractive: false });
          if (dark) decls.push(`background-color:${dark} !important`);
        }
        const fgVal = rule.style.getPropertyValue('color');
        if (fgVal && !fgVal.includes('var(')) {
          const dark = paletteApi.transformText(colorApi.parseColor(fgVal), OBSIDIAN_BASE);
          if (dark) decls.push(`color:${dark} !important`);
        }
        if (decls.length > 0) {
          const scoped = rule.selectorText
            .split(',')
            .map((sel) => `html[${ROOT_ATTR}="on"]:not(:has(:fullscreen)) ${sel.trim()}${HIGH_SPEC}`)
            .join(',');
          collected.push(`${scoped}{${decls.join(';')};}`);
        }
      }
    }

    let added = false;
    for (let i = 0; i < doc.styleSheets.length; i++) {
      const sheet = doc.styleSheets[i];
      if (!sheet || processedSheets.has(sheet)) continue;
      if (sheet.ownerNode && sheet.ownerNode.hasAttribute && sheet.ownerNode.hasAttribute('data-autodark-injected')) {
        processedSheets.add(sheet);
        continue;
      }
      try {
        walkRules(sheet.cssRules);
        processedSheets.add(sheet);
        added = true;
      } catch {
        // Cross-origin stylesheet — computed DOM engine still handles all rendered states cleanly.
        processedSheets.add(sheet);
      }
    }

    if (collected.length > 0) {
      sheetMirrorCss = sheetMirrorCss ? `${sheetMirrorCss}\n${collected.join('\n')}` : collected.join('\n');
      rulesVersion++;
      return true;
    }
    return added;
  }

  /**
   * Two-pass read-then-write dynamic restyler across light DOM and open Shadow DOM.
   * Temporarily disables AutoDark's root attribute so computed reads always see original colors
   * when re-analyzing mutated elements.
   */
  function visitShadowTree(sr, depth, win, writes, newRuleFlag, visitedShadow) {
    if (!sr || depth > 8 || visitedShadow.has(sr)) return;
    visitedShadow.add(sr);
    const isNewRoot = !shadowRoots.has(sr);
    shadowRoots.add(sr);
    if (isNewRoot && typeof onShadowRootDiscovered === 'function') {
      onShadowRootDiscovered(sr);
    }
    if (typeof sr.querySelectorAll !== 'function') return;

    const inner = sr.querySelectorAll('*');
    const limit = Math.min(inner.length, 600);
    for (let j = 0; j < limit; j++) {
      const child = inner[j];
      analyzeElement(child, win, writes, newRuleFlag);
      if (child.shadowRoot) {
        visitShadowTree(child.shadowRoot, depth + 1, win, writes, newRuleFlag, visitedShadow);
      }
    }
  }

  function applyDynamicStyles(win, doc, extraElements = null, onRemaining = null) {
    const html = doc.documentElement;
    if (!html || html.getAttribute(ROOT_ATTR) !== 'on' || !doc.body) return 0;

    rewriteAccessibleStylesheets(doc);

    const writes = [];
    const newRuleFlag = { changed: false };
    const visitedShadow = new Set();
    let remaining = null;

    // Freeze CSS transitions and disable dynamic overrides (plus our inline !important overrides)
    // synchronously while sampling raw colors so elements never strobe or sample mid-transition gray.
    const hadFill = html.hasAttribute(FILL_ATTR);
    const hadFreeze = html.hasAttribute(FREEZE_ATTR);
    const tempRestored = [];
    if (!hadFreeze) html.setAttribute(FREEZE_ATTR, '1');
    html.removeAttribute(ROOT_ATTR);
    if (hadFill) html.removeAttribute(FILL_ATTR);

    let pass1Failed = false;
    try {
      let elements;
      if (extraElements && extraElements.length > 0) {
        elements = extraElements.slice(0, MAX_EXTRA_ELEMENTS);
      } else {
        const all = [html, doc.body, ...doc.body.querySelectorAll('*')];
        if (all.length > MAX_INITIAL_ELEMENTS) {
          const initialSet = new Set(all.slice(0, MAX_INITIAL_ELEMENTS));
          // Pull late-in-DOM modals, dialogs, and popovers (e.g. React portals / cookie banners)
          // into the first synchronous pass so they are already dark when the veil lifts.
          const extraPriority = [];
          const overlays = doc.body.querySelectorAll('dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"], [popover]');
          for (let i = 0; i < overlays.length && extraPriority.length < 600; i++) {
            const ov = overlays[i];
            if (!ov || ov.nodeType !== 1) continue;
            if (!initialSet.has(ov)) {
              initialSet.add(ov);
              extraPriority.push(ov);
            }
            if (typeof ov.querySelectorAll === 'function') {
              const sub = ov.querySelectorAll('*');
              for (let j = 0; j < sub.length && extraPriority.length < 600; j++) {
                const ch = sub[j];
                if (ch && ch.nodeType === 1 && !initialSet.has(ch)) {
                  initialSet.add(ch);
                  extraPriority.push(ch);
                }
              }
            }
          }
          elements = all.slice(0, MAX_INITIAL_ELEMENTS).concat(extraPriority);
          const prioritySet = extraPriority.length > 0 ? new Set(extraPriority) : null;
          const tail = all.slice(MAX_INITIAL_ELEMENTS, MAX_TOTAL_INITIAL_ELEMENTS);
          remaining = prioritySet ? tail.filter((node) => !prioritySet.has(node)) : tail;
        } else {
          elements = all;
        }
      }

      if (inlineOverrides.size > 0) {
        for (const [el, saved] of inlineOverrides.entries()) {
          const snapshot = [];
          for (const [prop, entry] of saved.entries()) {
            snapshot.push([prop, el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]);
            if (entry.value) el.style.setProperty(prop, entry.value, entry.priority);
            else el.style.removeProperty(prop);
          }
          tempRestored.push([el, snapshot]);
        }
      }

      for (let i = 0; i < elements.length; i++) {
        const el = elements[i];
        if (!el || el.nodeType !== 1) continue;
        analyzeElement(el, win, writes, newRuleFlag);

        if (el.shadowRoot) {
          visitShadowTree(el.shadowRoot, 1, win, writes, newRuleFlag, visitedShadow);
        }
      }
    } catch (err) {
      pass1Failed = true;
      throw err;
    } finally {
      for (const [el, snapshot] of tempRestored) {
        for (const [prop, value, priority] of snapshot) {
          try {
            if (value) el.style.setProperty(prop, value, priority);
            else el.style.removeProperty(prop);
          } catch {
            // Detached or read-only style node.
          }
        }
      }
      html.setAttribute(ROOT_ATTR, 'on');
      if (hadFill) html.setAttribute(FILL_ATTR, '1');
      if (pass1Failed && !hadFreeze) html.removeAttribute(FREEZE_ATTR);
    }

    // Pass 2: batch all DOM attribute and inline !important override mutations while still frozen.
    for (const { el, attrUpdates, attrRemovals, inlineUpdates, inlineRemovals } of writes) {
      for (const attr of attrRemovals) {
        if (el.hasAttribute(attr)) el.removeAttribute(attr);
      }
      for (const [attr, token] of attrUpdates) {
        if (el.getAttribute(attr) !== token) el.setAttribute(attr, token);
      }
      for (const prop of inlineRemovals) {
        restoreInlineOverride(el, prop);
      }
      for (const [prop, darkValue] of inlineUpdates) {
        let saved = inlineOverrides.get(el);
        if (!saved) {
          saved = new Map();
          inlineOverrides.set(el, saved);
        }
        if (!saved.has(prop)) {
          saved.set(prop, {
            value: el.style.getPropertyValue(prop),
            priority: el.style.getPropertyPriority(prop),
          });
        }
        if (el.style.getPropertyValue(prop) !== darkValue || el.style.getPropertyPriority(prop) !== 'important') {
          el.style.setProperty(prop, darkValue, 'important');
        }
      }
    }

    // Mirror body's darkened background onto transparent <html> so short pages have zero bottom seam.
    if (!extraElements && doc.body.hasAttribute(AD_BG) && !html.hasAttribute(AD_BG)) {
      html.setAttribute(AD_BG, doc.body.getAttribute(AD_BG));
    }

    if (newRuleFlag.changed) rulesVersion++;
    flushDynamicStylesheet(doc, newRuleFlag.changed || visitedShadow.size > 0);
    if (!hadFreeze) {
      // Flush final dark styles while transition:none is still active so releasing the freeze
      // never animates from light or mid-transition gray back to dark.
      if (win.getComputedStyle) {
        void win.getComputedStyle(doc.body).backgroundColor;
      }
      html.removeAttribute(FREEZE_ATTR);
    }
    if (remaining && remaining.length > 0 && typeof onRemaining === 'function') {
      onRemaining(remaining);
    }
    return writes.length;
  }

  /**
   * Detects small dark monochrome transparent <img> logos (e.g., black wordmarks/SVG logos)
   * using an offscreen 32x32 canvas so they lift cleanly to crisp white on dark headers.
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

    if (opaque < 6) return false;
    if ((transparent / totalPixels) < 0.22) return false;
    return (darkOpaque / opaque) >= 0.88 && (monoOpaque / opaque) >= 0.88;
  }

  /**
   * Detects dark single-hue transparent <img> brand logos (e.g. navy blue university wordmarks
   * like Technion #003366) so a hue-preserving invert+hue-rotate lifts them cleanly on dark headers.
   */
  function isDarkTintedLogoPixels(rgba) {
    if (!rgba || rgba.length < 4) return false;
    const totalPixels = rgba.length / 4;
    let transparent = 0;
    let opaque = 0;
    let darkOpaque = 0;
    let chromatic = 0;
    let refHue = null;
    let sameHue = 0;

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
      if (lum < 0.14) darkOpaque++;
      const { h, s } = paletteApi.rgbToHsl({ r, g, b, a: 1 });
      if (s >= 0.22) {
        chromatic++;
        if (refHue === null) {
          refHue = h;
          sameHue++;
        } else {
          const diff = Math.abs(h - refHue);
          if (Math.min(diff, 360 - diff) <= 35) sameHue++;
        }
      }
    }

    if (opaque < 6) return false;
    if ((transparent / totalPixels) < 0.22) return false;
    if ((darkOpaque / opaque) < 0.88) return false;
    if (chromatic === 0) return false;
    return (sameHue / chromatic) >= 0.8;
  }

  function markMonochromeLogos(win, doc, extraImages = null) {
    const html = doc.documentElement;
    if (!html || html.getAttribute(ROOT_ATTR) !== 'on' || !doc.body || typeof doc.createElement !== 'function') {
      return 0;
    }

    const hasExplicit = Boolean(extraImages && extraImages.length > 0);
    const imgs = hasExplicit ? extraImages : doc.body.querySelectorAll('img');
    const limit = Math.min(imgs.length, hasExplicit ? 200 : 60);
    let tagged = 0;
    let canvas = null;
    let ctx = null;

    for (let i = 0; i < limit; i++) {
      const img = imgs[i];
      if (!img || img.tagName !== 'IMG') continue;
      if (scannedLogoNodes.has(img) || img.hasAttribute(MONO_LOGO_ATTR) || img.hasAttribute(DARK_LOGO_ATTR)) continue;
      if (!img.complete || img.naturalWidth < 6 || img.naturalHeight < 6) continue;

      const meta = `${img.alt || ''} ${img.className || ''} ${img.id || ''} ${img.getAttribute('src') || ''}`;
      if (/qr[-_ ]?code|qrcode|barcode|totp/i.test(meta)) {
        scannedLogoNodes.add(img);
        continue;
      }

      // Skip dark logos on bright badges/cards without permanently blacklisting menus that haven't darkened yet.
      const parentBg = getEffectiveParentBg(img);
      if (colorApi.luminance(parentBg) > 0.38) {
        continue;
      }

      const rect = img.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 6 || rect.width > 340 || rect.height > 140) {
        continue;
      }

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
        } else if (isDarkTintedLogoPixels(data)) {
          img.setAttribute(DARK_LOGO_ATTR, '1');
          tagged++;
        }
      } catch {
        // Cross-origin image without CORS headers: only invert explicit monochrome dark Material icon URLs.
        if (rect.width <= 40 && rect.height <= 40 && isBlackIconUrl(srcLower)) {
          img.setAttribute(MONO_LOGO_ATTR, '1');
          tagged++;
        }
      }
    }
    return tagged;
  }

  function setShadowRootListener(fn) {
    onShadowRootDiscovered = typeof fn === 'function' ? fn : null;
  }

  const api = {
    STYLE_ID,
    DYNAMIC_STYLE_ID,
    PDF_OVERLAY_ID,
    PDF_SVG_ID,
    PDF_FILTER_ID,
    PDF_ROOT_ATTR,
    PDF_TOOLBAR_HEIGHT_PX,
    ROOT_ATTR,
    FILL_ATTR,
    READY_ATTR,
    FREEZE_ATTR,
    MONO_LOGO_ATTR,
    DARK_LOGO_ATTR,
    buildRootFilter,
    buildThemeCss,
    buildPdfSvgFilterMarkup,
    buildPdfFilter,
    buildPdfCss,
    applyTheme,
    applyPdfTheme,
    updateThemeCss,
    updatePdfTheme,
    setReadyState,
    ensureStyleInHead,
    removeTheme,
    removePdfTheme,
    syncThemeColorMeta,
    applyDynamicStyles,
    rewriteAccessibleStylesheets,
    isMonochromeDarkLogoPixels,
    isDarkTintedLogoPixels,
    isBlackIconUrl,
    liftDarkSvgDataUrl,
    darkenLightSvgDataUrl,
    markMonochromeLogos,
    setShadowRootListener,
  };

  root.AutoDarkTheme = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
