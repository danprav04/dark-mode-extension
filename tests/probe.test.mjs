import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const probe = require('../src/core/probe.js');

describe('evaluateSignals', () => {
  it('detects classic natively dark sites (e.g. GitHub Dark, Linear, YouTube Dark)', () => {
    const res = probe.evaluateSignals({
      rootBgLum: 0.005,
      viewportMedianLum: 0.005,
      viewportDarkRatio: 0.96,
      viewportSamples: 25,
      textMedianLum: 0.82,
      textSamples: 18,
      colorScheme: 'dark',
      prefersDark: true,
      themeAttr: 'dark',
      bgHex: '#0d1117',
      textHex: '#e6edf3',
    });
    assert.equal(res.isDark, true);
    assert.equal(res.confidence, 'high');
    assert.match(res.reason, /#0d1117/);
  });

  it('detects classic light sites (e.g. Wikipedia, HN, bare HTML)', () => {
    const res = probe.evaluateSignals({
      rootBgLum: 1,
      viewportMedianLum: 0.98,
      viewportDarkRatio: 0.0,
      viewportSamples: 25,
      textMedianLum: 0.02,
      textSamples: 20,
      colorScheme: 'light',
      prefersDark: false,
      themeAttr: 'none',
      bgHex: '#ffffff',
      textHex: '#202122',
    });
    assert.equal(res.isDark, false);
    assert.equal(res.confidence, 'high');
  });

  it('does NOT mistake #909090 medium-light gray pages for native dark mode', () => {
    const res = probe.evaluateSignals({
      rootBgLum: 0.278,
      viewportMedianLum: 0.278,
      viewportDarkRatio: 0,
      viewportSamples: 20,
      textMedianLum: 0.01,
      textSamples: 10,
      colorScheme: 'normal',
      prefersDark: false,
      themeAttr: 'none',
      bgHex: '#909090',
      textHex: '#111111',
    });
    assert.equal(res.isDark, false);
  });

  it('treats landing pages with a tall dark hero over a long light article as light', () => {
    const res = probe.evaluateSignals({
      rootBgLum: 1,
      viewportMedianLum: 0.02,
      viewportDarkRatio: 0.84,
      viewportSamples: 25,
      textMedianLum: 0.9,
      textSamples: 8,
      mainArticleLight: true,
      colorScheme: 'normal',
      prefersDark: false,
      themeAttr: 'none',
      bgHex: '#10141c',
      textHex: '#f4f4f5',
    });
    assert.equal(res.isDark, false);
    assert.match(res.reason, /below dark hero/i);
  });

  it('detects white-body sites whose full-viewport app shell is actually dark', () => {
    const res = probe.evaluateSignals({
      rootBgLum: 1,
      viewportMedianLum: 0.02,
      viewportDarkRatio: 0.88,
      viewportSamples: 24,
      textMedianLum: 0.78,
      textSamples: 16,
      colorScheme: 'normal',
      prefersDark: false,
      themeAttr: 'none',
      bgHex: '#18181b',
      textHex: '#e4e4e7',
    });
    assert.equal(res.isDark, true);
  });

  it('does NOT falsely mark a light reading page as dark when body is dark behind a white sheet', () => {
    const res = probe.evaluateSignals({
      rootBgLum: 0.01,
      viewportMedianLum: 0.95,
      viewportDarkRatio: 0.16,
      viewportSamples: 25,
      textMedianLum: 0.03,
      textSamples: 14,
      colorScheme: 'normal',
      prefersDark: false,
      themeAttr: 'none',
      bgHex: '#fcfcfc',
      textHex: '#1a1a1a',
    });
    assert.equal(res.isDark, false);
  });

  it('detects mid-slate / dim dark themes (e.g. #282c34 with bright text)', () => {
    const res = probe.evaluateSignals({
      rootBgLum: 0.03,
      viewportMedianLum: 0.03,
      viewportDarkRatio: 0.92,
      viewportSamples: 20,
      textMedianLum: 0.58,
      textSamples: 12,
      colorScheme: 'normal',
      prefersDark: false,
      themeAttr: 'none',
      bgHex: '#282c34',
      textHex: '#c8cdd5',
    });
    assert.equal(res.isDark, true);
  });

  it('does NOT trust stale class="dark" or color-scheme: light dark on an actually white site', () => {
    const res = probe.evaluateSignals({
      rootBgLum: 1,
      viewportMedianLum: 0.99,
      viewportDarkRatio: 0.04,
      viewportSamples: 25,
      textMedianLum: 0.02,
      textSamples: 15,
      colorScheme: 'light dark',
      prefersDark: true,
      themeAttr: 'dark',
      bgHex: '#ffffff',
      textHex: '#111111',
    });
    assert.equal(res.isDark, false);
  });

  it('handles sparse pages with few viewport samples using rootBgLum and metadata', () => {
    const sparseDark = probe.evaluateSignals({
      rootBgLum: 0.02,
      viewportMedianLum: null,
      viewportDarkRatio: 0,
      viewportSamples: 0,
      textMedianLum: null,
      textSamples: 0,
      colorScheme: 'dark',
      prefersDark: true,
      themeAttr: 'none',
      bgHex: '#121212',
      textHex: null,
    });
    assert.equal(sparseDark.isDark, true);

    const sparseLight = probe.evaluateSignals({
      rootBgLum: 1,
      viewportMedianLum: null,
      viewportDarkRatio: 0,
      viewportSamples: 0,
      textMedianLum: null,
      textSamples: 0,
      colorScheme: 'normal',
      prefersDark: false,
      themeAttr: 'none',
      bgHex: '#ffffff',
      textHex: null,
    });
    assert.equal(sparseLight.isDark, false);
  });
});

describe('detectThemeAttribute & collectDomSignals idempotency', () => {
  function makeDoc(htmlAttrs = {}, htmlClasses = [], bodyAttrs = {}, bodyClasses = []) {
    const makeEl = (attrs, classes) => ({
      getAttribute: (name) => attrs[name] ?? null,
      hasAttribute: (name) => Object.prototype.hasOwnProperty.call(attrs, name),
      setAttribute: (name, val) => { attrs[name] = String(val); },
      removeAttribute: (name) => { delete attrs[name]; },
      classList: classes,
    });
    return {
      documentElement: makeEl(htmlAttrs, htmlClasses),
      body: makeEl(bodyAttrs, bodyClasses),
    };
  }

  it('matches exact dark/light framework attributes and classes without substring false positives', () => {
    assert.equal(probe.detectThemeAttribute(makeDoc({ 'data-theme': 'dark' })), 'dark');
    assert.equal(probe.detectThemeAttribute(makeDoc({ 'data-mantine-color-scheme': 'dark' })), 'dark');
    assert.equal(probe.detectThemeAttribute(makeDoc({ 'data-mui-color-scheme': 'dark' })), 'dark');
    assert.equal(probe.detectThemeAttribute(makeDoc({}, ['dark-mode'])), 'dark');
    assert.equal(probe.detectThemeAttribute(makeDoc({}, [], { 'data-bs-theme': 'light' })), 'light');
    assert.equal(probe.detectThemeAttribute(makeDoc({}, ['sidebar-dark', 'darkness'])), 'none');
    assert.equal(probe.detectThemeAttribute(makeDoc({ 'data-theme': 'dark' }, [], { 'data-theme': 'light' })), 'none');
  });

  it('strips AutoDark root attributes during collectDomSignals and restores them afterward', () => {
    const htmlAttrs = { 'data-autodark': 'on', 'data-autodark-fill': '1' };
    const doc = makeDoc(htmlAttrs);
    doc.querySelector = () => null;
    doc.querySelectorAll = () => [];
    const win = {
      innerWidth: 1024,
      innerHeight: 720,
      matchMedia: () => ({ matches: false }),
      getComputedStyle: (el) => ({
        colorScheme: el === doc.documentElement && el.hasAttribute('data-autodark') ? 'dark' : 'normal',
        backgroundColor: el === doc.documentElement && el.hasAttribute('data-autodark-fill') ? 'rgb(255, 255, 255)' : 'rgba(0, 0, 0, 0)',
        backgroundImage: 'none',
      }),
    };

    const signals = probe.collectDomSignals(win, doc);
    assert.equal(signals.colorScheme, 'normal');
    assert.equal(signals.rootIsTransparent, true);
    assert.equal(signals.bgHex, '#ffffff');
    // Both attributes must be restored after synchronous probing.
    assert.equal(htmlAttrs['data-autodark'], 'on');
    assert.equal(htmlAttrs['data-autodark-fill'], '1');
  });

  it('marks data-autodark-ready="probing" while anti-flash veil is active and preserves existing ready state', () => {
    const freshAttrs = {};
    const freshDoc = makeDoc(freshAttrs);
    freshDoc.querySelector = () => null;
    freshDoc.querySelectorAll = () => [];
    const seenReadyStates = [];
    const seenFreezeStates = [];
    const freshWin = {
      innerWidth: 1024,
      innerHeight: 720,
      matchMedia: () => ({ matches: false }),
      getComputedStyle: (el) => {
        const htmlEl = el === freshDoc.documentElement ? el : freshDoc.documentElement;
        if (el === freshDoc.documentElement) {
          seenReadyStates.push(el.getAttribute('data-autodark-ready'));
          seenFreezeStates.push(el.getAttribute('data-autodark-freeze'));
        }
        const veiled = !htmlEl.hasAttribute('data-autodark-ready');
        return {
          colorScheme: veiled ? 'dark' : 'light',
          backgroundColor: el === freshDoc.documentElement
            ? (veiled ? 'rgb(19, 21, 25)' : 'rgb(255, 255, 255)')
            : 'rgba(0, 0, 0, 0)',
          backgroundImage: 'none',
        };
      },
    };

    const freshSignals = probe.collectDomSignals(freshWin, freshDoc);
    assert.equal(freshSignals.colorScheme, 'light');
    assert.equal(freshSignals.bgHex, '#ffffff');
    assert.ok(seenReadyStates.includes('probing'));
    assert.ok(seenFreezeStates.includes('1'));
    assert.equal(freshDoc.documentElement.hasAttribute('data-autodark-ready'), false);
    assert.equal(freshDoc.documentElement.hasAttribute('data-autodark-freeze'), false);

    // Already-revealed pages must keep their existing ready attribute untouched.
    const revealedAttrs = { 'data-autodark-ready': 'darkened', 'data-autodark': 'on' };
    const revealedDoc = makeDoc(revealedAttrs);
    revealedDoc.querySelector = () => null;
    revealedDoc.querySelectorAll = () => [];
    probe.collectDomSignals(freshWin, revealedDoc);
    assert.equal(revealedAttrs['data-autodark-ready'], 'darkened');
    assert.equal(revealedAttrs['data-autodark'], 'on');
  });

  it('ignores translucent dark modal scrims and high-z-index viewers (e.g. OneDrive PDF preview) while preserving dark app shells', () => {
    function makeOverlayEl(tag, styles, attrs = {}, rect = { width: 1280, height: 720, top: 0, left: 0, right: 1280, bottom: 720 }, text = '') {
      const m = new Map(Object.entries(attrs));
      return {
        nodeType: 1,
        tagName: tag,
        parentElement: null,
        childNodes: text ? [{ nodeType: 3, nodeValue: text }] : [],
        hasAttribute: (k) => m.has(k),
        getAttribute: (k) => m.get(k) ?? null,
        setAttribute: (k, v) => m.set(k, String(v)),
        removeAttribute: (k) => m.delete(k),
        classList: [],
        getBoundingClientRect: () => rect,
        _styles: {
          display: 'block',
          visibility: 'visible',
          opacity: '1',
          position: 'static',
          zIndex: 'auto',
          backgroundColor: 'rgba(0, 0, 0, 0)',
          backgroundImage: 'none',
          color: 'rgb(17, 17, 17)',
          colorScheme: 'normal',
          ...styles,
        },
      };
    }

    // Case 1: OneDrive translucent dark viewer over a light SharePoint list, with white toolbar text inside modal.
    const html1 = makeOverlayEl('HTML', { backgroundColor: 'rgb(255, 255, 255)', colorScheme: 'light' }, { 'data-autodark-ready': 'darkened' });
    const body1 = makeOverlayEl('BODY', { backgroundColor: 'rgb(255, 255, 255)' });
    const listRow = makeOverlayEl('DIV', { backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(32, 31, 30)' }, {}, undefined, 'Rivka Avital');
    const scrim = makeOverlayEl('DIV', { position: 'fixed', zIndex: '1000', backgroundColor: 'rgba(32, 31, 30, 0.9)' });
    const viewerBox = makeOverlayEl('DIV', { backgroundColor: 'rgb(26, 26, 26)' }, { role: 'dialog', 'aria-modal': 'true' });
    const viewerLabel = makeOverlayEl('SPAN', { color: 'rgb(255, 255, 255)' }, {}, { width: 120, height: 24, top: 20, left: 20, right: 140, bottom: 44 }, 'Table of contents');
    const pdfCanvas = makeOverlayEl('CANVAS', {});
    listRow.parentElement = body1;
    scrim.parentElement = body1;
    viewerBox.parentElement = scrim;
    viewerLabel.parentElement = viewerBox;
    pdfCanvas.parentElement = viewerBox;
    body1.querySelectorAll = (sel) => (sel.startsWith('main ') ? [viewerLabel] : sel === '*' ? [] : [listRow, viewerLabel]);

    const doc1 = {
      documentElement: html1,
      body: body1,
      querySelector: () => null,
      querySelectorAll: () => [],
      elementsFromPoint: () => [pdfCanvas, viewerBox, scrim, listRow, body1, html1],
    };
    const win1 = {
      innerWidth: 1280,
      innerHeight: 720,
      matchMedia: () => ({ matches: false }),
      getComputedStyle: (el) => el._styles,
    };

    const verdict1 = probe.probeDocument(win1, doc1);
    assert.equal(verdict1.isDark, false);
    assert.equal(verdict1.hasModalOverlay, true);
    assert.equal(verdict1.bgHex, '#ffffff');
    assert.equal(verdict1.textHex, '#201f1e');

    // Case 2: Opaque fixed high-z-index viewer (no ARIA role) over light root.
    const html2 = makeOverlayEl('HTML', { backgroundColor: 'rgb(255, 255, 255)' }, { 'data-autodark-ready': 'darkened' });
    const body2 = makeOverlayEl('BODY', { backgroundColor: 'rgba(0, 0, 0, 0)' });
    const opaqueViewer = makeOverlayEl('DIV', { position: 'fixed', zIndex: '10000', backgroundColor: 'rgb(20, 20, 22)' });
    const doc2 = {
      documentElement: html2,
      body: body2,
      querySelector: () => null,
      querySelectorAll: () => [],
      elementsFromPoint: () => [opaqueViewer, body2, html2],
    };
    const verdict2 = probe.probeDocument(win1, doc2);
    assert.equal(verdict2.isDark, false);
    assert.equal(verdict2.hasModalOverlay, true);

    // Case 3: Real opaque dark SPA app shell (z-index: 0, non-dialog) on white body stays native-dark.
    const html3 = makeOverlayEl('HTML', { backgroundColor: 'rgb(255, 255, 255)' }, { 'data-autodark-ready': 'darkened' });
    const body3 = makeOverlayEl('BODY', { backgroundColor: 'rgba(0, 0, 0, 0)' });
    const appShell = makeOverlayEl('DIV', { position: 'fixed', zIndex: '0', backgroundColor: 'rgb(24, 24, 27)' });
    body3.querySelectorAll = () => [];
    const doc3 = {
      documentElement: html3,
      body: body3,
      querySelector: () => null,
      querySelectorAll: () => [],
      elementsFromPoint: () => [appShell, body3, html3],
    };
    const verdict3 = probe.probeDocument(win1, doc3);
    assert.equal(verdict3.isDark, true);
    assert.equal(verdict3.hasModalOverlay, false);
  });
});
