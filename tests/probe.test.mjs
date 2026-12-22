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

  it('does NOT darken a site with light hero text and dark header when >70% is light', () => {
    const res = probe.evaluateSignals({
      rootBgLum: 1,
      viewportMedianLum: 0.92,
      viewportDarkRatio: 0.2,
      viewportSamples: 25,
      textMedianLum: 0.08,
      textSamples: 18,
      colorScheme: 'normal',
      prefersDark: false,
      themeAttr: 'none',
      bgHex: '#f5f5f5',
      textHex: '#222222',
    });
    assert.equal(res.isDark, false);
  });
});

describe('detectThemeAttribute', () => {
  function makeDoc(htmlAttrs = {}, htmlClasses = [], bodyAttrs = {}, bodyClasses = []) {
    const makeEl = (attrs, classes) => ({
      getAttribute: (name) => attrs[name] ?? null,
      classList: classes,
    });
    return {
      documentElement: makeEl(htmlAttrs, htmlClasses),
      body: makeEl(bodyAttrs, bodyClasses),
    };
  }

  it('matches exact dark/light attributes and classes without substring false positives', () => {
    assert.equal(probe.detectThemeAttribute(makeDoc({ 'data-theme': 'dark' })), 'dark');
    assert.equal(probe.detectThemeAttribute(makeDoc({}, ['dark-mode'])), 'dark');
    assert.equal(probe.detectThemeAttribute(makeDoc({}, [], { 'data-bs-theme': 'light' })), 'light');
    assert.equal(probe.detectThemeAttribute(makeDoc({}, ['sidebar-dark', 'darkness'])), 'none');
    assert.equal(probe.detectThemeAttribute(makeDoc({ 'data-theme': 'dark' }, [], { 'data-theme': 'light' })), 'none');
  });
});
