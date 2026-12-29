import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const theme = require('../src/content/theme.js');

describe('dynamic theme engine CSS builder', () => {
  it('uses zero root filter by default for native font rendering and appends tuning only when adjusted', () => {
    assert.equal(theme.buildRootFilter({ brightness: 100, contrast: 100, warmth: 0 }), 'none');
    const defaultCss = theme.buildThemeCss({ brightness: 100, contrast: 100, warmth: 0 });
    const rootBlock = defaultCss.match(/html\[data-autodark="on"\]:not\(:has\(:fullscreen\)\)\s*\{[^}]*\}/)[0];
    assert.doesNotMatch(rootBlock, /filter:/);
    assert.doesNotMatch(rootBlock, /hue-rotate/);

    assert.equal(
      theme.buildRootFilter({ brightness: 92, contrast: 105, warmth: 12 }),
      'brightness(92%) contrast(105%) sepia(12%)',
    );
    const tunedCss = theme.buildThemeCss({ brightness: 92, contrast: 105, warmth: 12 });
    assert.match(tunedCss, /filter: brightness\(92%\) contrast\(105%\) sepia\(12%\) !important;/);
  });

  it('scopes styles to @media screen, resets on @media print, and protects logos & selection', () => {
    const css = theme.buildThemeCss({ brightness: 100, contrast: 100, warmth: 0 });
    assert.match(css, /@media screen/);
    assert.match(css, /@media print/);
    assert.match(css, /:not\(:has\(:fullscreen\)\)/);
    assert.match(css, /color-scheme:\s*dark\s*!important;/);
    assert.match(css, /background-color:\s*#131519;/);
    assert.match(css, /::selection/);
    assert.match(css, /data-autodark-mono-logo="1"/);
    assert.match(css, /data-ad-ph="1"\](?::not\(#[^)]+\))*::placeholder/);
  });

  it('identifies monochrome dark transparent logos and ignores colorful or opaque images', () => {
    const darkLogo = new Uint8ClampedArray(100 * 4);
    for (let i = 60; i < 100; i++) darkLogo[i * 4 + 3] = 255;
    assert.equal(theme.isMonochromeDarkLogoPixels(darkLogo), true);

    const colorLogo = new Uint8ClampedArray(100 * 4);
    for (let i = 60; i < 100; i++) {
      colorLogo[i * 4 + 1] = 85;
      colorLogo[i * 4 + 2] = 255;
      colorLogo[i * 4 + 3] = 255;
    }
    assert.equal(theme.isMonochromeDarkLogoPixels(colorLogo), false);

    const opaqueDark = new Uint8ClampedArray(100 * 4);
    for (let i = 0; i < 100; i++) opaqueDark[i * 4 + 3] = 255;
    assert.equal(theme.isMonochromeDarkLogoPixels(opaqueDark), false);
  });

  it('identifies dark single-hue transparent brand logos (e.g. navy #003366) while ignoring multi-color or bright logos', () => {
    const css = theme.buildThemeCss({ brightness: 100, contrast: 100, warmth: 0 });
    assert.match(css, /data-autodark-dark-logo="1"/);
    assert.match(css, /hue-rotate\(180deg\)/);

    // Technion navy #003366 on transparent background
    const navyLogo = new Uint8ClampedArray(100 * 4);
    for (let i = 60; i < 100; i++) {
      navyLogo[i * 4] = 0;
      navyLogo[i * 4 + 1] = 51;
      navyLogo[i * 4 + 2] = 102;
      navyLogo[i * 4 + 3] = 255;
    }
    assert.equal(theme.isMonochromeDarkLogoPixels(navyLogo), false);
    assert.equal(theme.isDarkTintedLogoPixels(navyLogo), true);

    // Multi-hue dark icon (dark red + dark green) must NOT be inverted
    const multiHue = new Uint8ClampedArray(100 * 4);
    for (let i = 60; i < 80; i++) {
      multiHue[i * 4] = 90;
      multiHue[i * 4 + 3] = 255;
    }
    for (let i = 80; i < 100; i++) {
      multiHue[i * 4 + 1] = 90;
      multiHue[i * 4 + 3] = 255;
    }
    assert.equal(theme.isDarkTintedLogoPixels(multiHue), false);

    // Bright brand blue logo (#1a73e8) is already legible -> ignored
    const brightLogo = new Uint8ClampedArray(100 * 4);
    for (let i = 60; i < 100; i++) {
      brightLogo[i * 4] = 26;
      brightLogo[i * 4 + 1] = 115;
      brightLogo[i * 4 + 2] = 232;
      brightLogo[i * 4 + 3] = 255;
    }
    assert.equal(theme.isDarkTintedLogoPixels(brightLogo), false);
  });

  it('lifts dark SVG data URLs with single quotes, <style> blocks, or rgb() fills and darkens large SVG gradients', () => {
    const sqSvg = `url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'><path d='M0 0'/></svg>")`;
    const liftedSq = theme.liftDarkSvgDataUrl(sqSvg);
    assert.ok(liftedSq);
    assert.match(decodeURIComponent(liftedSq), /fill="#d4d8e0"/);

    const styleSvg = `url("data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%27%3E%3Cstyle%3E.a%7Bfill%3A%23000%7D%3C%2Fstyle%3E%3Cpath%20class%3D%27a%27%20d%3D%27M0%200%27%2F%3E%3C%2Fsvg%3E")`;
    const liftedStyle = theme.liftDarkSvgDataUrl(styleSvg);
    assert.ok(liftedStyle);
    assert.match(decodeURIComponent(liftedStyle), /\.a\{fill:#d4d8e0\}/);

    const rgbSvg = `url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'><path fill='rgb(0, 0, 0)' d='M0 0'/></svg>")`;
    const liftedRgb = theme.liftDarkSvgDataUrl(rgbSvg);
    assert.ok(liftedRgb);
    assert.match(decodeURIComponent(liftedRgb), /fill='#d4d8e0'/);

    const lightGradSvg = `url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'><defs><linearGradient id='g'><stop offset='0%' stop-color='white'/><stop offset='100%' stop-color='rgb(209, 209, 211)'/></linearGradient></defs><rect width='100%' height='100%' fill='url(#g)'/></svg>")`;
    const darkGradSvg = theme.darkenLightSvgDataUrl(lightGradSvg);
    assert.ok(darkGradSvg);
    assert.doesNotMatch(decodeURIComponent(darkGradSvg), /stop-color='white'/i);
    assert.doesNotMatch(decodeURIComponent(darkGradSvg), /209,\s*209,\s*211/);

    // Colorful SVG gradients must be left untouched.
    const colorGradSvg = `url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'><defs><linearGradient id='g'><stop offset='0%' stop-color='#ff3366'/></linearGradient></defs></svg>")`;
    assert.equal(theme.darkenLightSvgDataUrl(colorGradSvg), null);
  });

  it('applies dynamic styles to mask icons, multi-layer gradient+url backgrounds, and currentColor SVG sprites', () => {
    const styleStore = new Map();
    function makeEl(tag, styles, rect = { width: 20, height: 20 }, children = []) {
      const attrs = new Map();
      return {
        nodeType: 1,
        tagName: tag,
        children,
        textContent: '',
        parentElement: null,
        style: { getPropertyPriority: () => '', getPropertyValue: () => '', setProperty: () => {}, removeProperty: () => {} },
        getBoundingClientRect: () => rect,
        hasAttribute: (k) => attrs.has(k),
        getAttribute: (k) => attrs.get(k) ?? null,
        setAttribute: (k, v) => attrs.set(k, String(v)),
        removeAttribute: (k) => attrs.delete(k),
        shadowRoot: null,
        _styles: styles,
      };
    }

    const html = makeEl('HTML', { display: 'block', backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(0, 0, 0)', backgroundImage: 'none' }, { width: 1280, height: 800 });
    html.setAttribute('data-autodark', 'on');
    const body = makeEl('BODY', { display: 'block', backgroundColor: 'rgb(24, 25, 29)', color: 'rgb(228, 231, 237)', backgroundImage: 'none' }, { width: 1280, height: 800 });
    const shelf = makeEl('DIV', {
      display: 'block',
      backgroundColor: 'rgba(0, 0, 0, 0)',
      color: 'rgb(228, 231, 237)',
      backgroundImage: 'linear-gradient(180deg, rgba(255, 255, 255, 0.8), rgba(255, 255, 255, 0.15)), url("https://cdn.example.com/tex.png")',
    }, { width: 1200, height: 320 });
    const maskIcon = makeEl('SPAN', {
      display: 'inline-block',
      backgroundColor: 'rgb(0, 0, 0)',
      color: 'rgb(0, 0, 0)',
      backgroundImage: 'none',
      maskImage: 'url("https://cdn.example.com/home.svg")',
    }, { width: 20, height: 20 });
    const useEl = makeEl('USE', {
      display: 'inline',
      backgroundColor: 'rgba(0, 0, 0, 0)',
      color: 'rgb(0, 0, 0)',
      fill: 'rgb(0, 0, 0)',
      stroke: 'none',
      strokeWidth: '0',
    }, { width: 20, height: 20 });
    const svg = makeEl('SVG', {
      display: 'inline-block',
      backgroundColor: 'rgba(0, 0, 0, 0)',
      color: 'rgb(0, 0, 0)',
      fill: 'none',
      stroke: 'none',
      strokeWidth: '0',
    }, { width: 20, height: 20 }, [useEl]);

    shelf.parentElement = body;
    maskIcon.parentElement = body;
    svg.parentElement = body;
    useEl.parentElement = svg;
    const all = [shelf, maskIcon, svg, useEl];
    body.querySelectorAll = () => all;

    const dynStyle = { id: theme.DYNAMIC_STYLE_ID, textContent: '', parentNode: null, setAttribute: () => {} };
    const doc = {
      documentElement: html,
      body,
      head: { appendChild: (n) => { n.parentNode = doc.head; styleStore.set(n.id, n); } },
      styleSheets: [],
      getElementById: (id) => styleStore.get(id) || null,
      createElement: (tag) => (tag === 'style' ? dynStyle : makeEl(tag.toUpperCase(), {})),
    };
    const win = {
      getComputedStyle: (el, pseudo) => (pseudo ? { content: 'none' } : { backgroundImage: 'none', boxShadow: 'none', ...el._styles }),
    };

    theme.applyDynamicStyles(win, doc);
    assert.ok(shelf.hasAttribute('data-ad-bi'), 'Expected multi-layer gradient+url shelf to be darkened');
    assert.doesNotMatch(dynStyle.textContent, /255,\s*255,\s*255/);
    assert.match(dynStyle.textContent, /tex\.png/);
    assert.ok(maskIcon.hasAttribute('data-ad-bg'), 'Expected dark CSS mask-image icon to be lifted');
    assert.ok(svg.hasAttribute('data-ad-fg'), 'Expected dark currentColor on <svg> to be lifted');
    assert.ok(useEl.hasAttribute('data-ad-fg'), 'Expected dark currentColor on <use> to be lifted');
  });

  it('builds toolbar-safe, margin-preserving SVG backdrop-filter CSS for Chrome PDFs', () => {
    const defaultPdfCss = theme.buildPdfCss({ brightness: 100, contrast: 100, warmth: 0 });
    assert.match(defaultPdfCss, /inset:\s*56px 0 0 0 !important;/);
    assert.match(defaultPdfCss, /pointer-events:\s*none !important;/);
    assert.match(defaultPdfCss, /backdrop-filter:\s*url\(#autodark-pdf-filter\) !important;/);
    assert.match(defaultPdfCss, /@media print[\s\S]*display:\s*none !important;/);

    const warmPdfCss = theme.buildPdfCss({ brightness: 95, contrast: 105, warmth: 10 });
    assert.match(
      warmPdfCss,
      /backdrop-filter:\s*url\(#autodark-pdf-filter\) brightness\(95%\) contrast\(105%\) sepia\(10%\) !important;/,
    );

    const svgMarkup = theme.buildPdfSvgFilterMarkup();
    assert.match(svgMarkup, /color-interpolation-filters="sRGB"/);
    assert.match(svgMarkup, /slope="-0\.84" intercept="0\.92"/);
    assert.match(svgMarkup, /type="hueRotate" values="180"/);
    assert.match(svgMarkup, /<feMerge>/);
  });

  it('configures DNR rule safely to strip broken inline UTF-8 PDF Content-Disposition headers', () => {
    const rules = JSON.parse(fs.readFileSync(new URL('../rules/pdf-utf8-title.json', import.meta.url), 'utf8'));
    assert.equal(rules.length, 1);
    const rule = rules[0];
    assert.equal(rule.action.type, 'modifyHeaders');
    assert.deepEqual(rule.action.responseHeaders, [{ header: 'content-disposition', operation: 'remove' }]);
    assert.deepEqual(rule.condition.resourceTypes, ['main_frame']);
    assert.deepEqual(rule.condition.responseHeaders, [{
      header: 'content-disposition',
      values: ['*inline*'],
      excludedValues: ['*filename\\*=*'],
    }]);

    const re = new RegExp(rule.condition.regexFilter, 'i');
    const hebrewUrl = 'https://moodle26.technion.ac.il/pluginfile.php/215517/mod_assign/introattachment/0/' + encodeURIComponent('גיליון3.pdf');
    assert.equal(re.test(hebrewUrl), true);
    assert.equal(re.test(hebrewUrl + '?v=2'), true);
    assert.equal(re.test('https://arxiv.org/pdf/2401.12345.pdf'), false);
    assert.equal(re.test('https://example.com/' + encodeURIComponent('שלום.html')), false);
  });

  it('ships valid anti-flash CSS veil with non-important opacity so pure-CSS failsafe always works', () => {
    const css = fs.readFileSync(new URL('../src/content/anti-flash.css', import.meta.url), 'utf8');
    assert.match(css, /html:not\(\[data-autodark-ready\]\)/);
    assert.match(css, /color-scheme:\s*dark\s*!important;/);
    assert.match(css, /background-color:\s*#131519\s*!important;/);
    assert.match(css, /pointer-events:\s*none\s*!important;/);
    assert.match(css, /@keyframes\s+autodark-veil-failsafe/);
    assert.match(css, /animation:\s*autodark-veil-failsafe\s+1\.2s\s+step-end\s+forwards\s*!important;/);
    assert.doesNotMatch(css, /opacity:\s*1\s*!important;/);
    assert.doesNotMatch(css, /visibility:\s*visible\s*!important;/);

    const themeCss = theme.buildThemeCss({ brightness: 100, contrast: 100, warmth: 0 });
    assert.match(themeCss, /data-autodark-fill="1"/);
    assert.match(themeCss, /:not\(\[data-autodark-ready\]\)/);

    const manifest = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.ok(manifest.permissions.includes('scripting'));
    assert.equal(manifest.version, pkg.version);
  });

  it('reveals anti-flash veil atomically via setReadyState and prioritizes late modals past 4000 nodes', () => {
    const attrs = new Map();
    const events = [];
    const html = {
      hasAttribute: (k) => attrs.has(k),
      getAttribute: (k) => attrs.get(k) ?? null,
      setAttribute: (k, v) => { events.push(`set:${k}=${v}`); attrs.set(k, String(v)); },
      removeAttribute: (k) => { events.push(`del:${k}`); attrs.delete(k); },
    };
    const body = { _tag: 'BODY' };
    const doc = {
      documentElement: html,
      body,
      defaultView: {
        getComputedStyle: () => { events.push('flush'); return { opacity: '1' }; },
      },
    };

    theme.setReadyState(doc, 'darkened');
    assert.deepEqual(events, [
      'set:data-autodark-freeze=1',
      'set:data-autodark-ready=darkened',
      'flush',
      'del:data-autodark-freeze',
    ]);

    // Late modal portal placed past index 4000 must still be darkened in the initial pass.
    const styleStore = new Map();
    function makeEl(tag, styles, elAttrs = {}) {
      const m = new Map(Object.entries(elAttrs));
      return {
        nodeType: 1,
        tagName: tag,
        children: [],
        textContent: '',
        parentElement: null,
        style: { getPropertyPriority: () => '', getPropertyValue: () => '', setProperty: () => {}, removeProperty: () => {} },
        getBoundingClientRect: () => ({ width: 500, height: 300 }),
        hasAttribute: (k) => m.has(k),
        getAttribute: (k) => m.get(k) ?? null,
        setAttribute: (k, v) => m.set(k, String(v)),
        removeAttribute: (k) => m.delete(k),
        querySelectorAll: () => [],
        shadowRoot: null,
        _styles: styles,
      };
    }

    const rHtml = makeEl('HTML', { display: 'block', backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(0, 0, 0)', backgroundImage: 'none' }, { 'data-autodark': 'on' });
    const rBody = makeEl('BODY', { display: 'block', backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(0, 0, 0)', backgroundImage: 'none' });
    const filler = Array.from({ length: 4050 }, () => {
      const el = makeEl('DIV', { display: 'block', backgroundColor: 'rgba(0, 0, 0, 0)', color: 'rgb(0, 0, 0)', backgroundImage: 'none' });
      el.parentElement = rBody;
      return el;
    });
    const lateModal = makeEl('DIV', { display: 'block', backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(0, 0, 0)', backgroundImage: 'none' }, { role: 'dialog' });
    lateModal.parentElement = rBody;
    filler.push(lateModal);
    rBody.querySelectorAll = (sel) => (sel === '*' ? filler : [lateModal]);

    const dynStyle = { id: theme.DYNAMIC_STYLE_ID, textContent: '', parentNode: null, setAttribute: () => {} };
    const rDoc = {
      documentElement: rHtml,
      body: rBody,
      head: { appendChild: (n) => { n.parentNode = rDoc.head; styleStore.set(n.id, n); } },
      styleSheets: [],
      getElementById: (id) => styleStore.get(id) || null,
      createElement: (tag) => (tag === 'style' ? dynStyle : makeEl(tag.toUpperCase(), {})),
    };
    const rWin = {
      getComputedStyle: (el, pseudo) => (pseudo ? { content: 'none' } : { backgroundImage: 'none', boxShadow: 'none', ...el._styles }),
    };

    let remainingNodes = [];
    theme.applyDynamicStyles(rWin, rDoc, null, (rem) => { remainingNodes = rem; });
    assert.ok(lateModal.hasAttribute('data-ad-bg'), 'Expected late modal portal past 4000 nodes to be darkened immediately');
    assert.equal(remainingNodes.includes(lateModal), false, 'Expected prioritized modal not to be duplicated in remaining backlog');
  });
});
