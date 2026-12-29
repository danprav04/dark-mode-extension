import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const settingsApi = require('../src/core/settings.js');

describe('hostname normalization & validation', () => {
  it('normalizes URLs, casing, trailing dots, ports, IDNs, and leading www.', () => {
    assert.equal(settingsApi.normalizeHostname('https://www.Example.COM/docs?a=1#top'), 'example.com');
    assert.equal(settingsApi.normalizeHostname('WWW.Wikipedia.org.'), 'wikipedia.org');
    assert.equal(settingsApi.normalizeHostname('localhost:3000/app'), 'localhost');
    assert.equal(settingsApi.normalizeHostname('www2.example.com'), 'www2.example.com');
    assert.equal(settingsApi.normalizeHostname('*.Docs.Example.com'), '*.docs.example.com');
    assert.equal(settingsApi.normalizeHostname('www.com'), 'www.com');
    assert.equal(settingsApi.normalizeHostname('münchen.de'), 'xn--mnchen-3ya.de');
    assert.equal(settingsApi.normalizeHostname('[::1]:8080'), '[::1]');
  });

  it('extracts hosts only from supported http/https URLs', () => {
    assert.equal(settingsApi.extractSiteHost('https://www.github.com/danprav04'), 'github.com');
    assert.equal(settingsApi.extractSiteHost('http://127.0.0.1:8080/index.html'), '127.0.0.1');
    assert.equal(settingsApi.extractSiteHost('chrome://extensions'), null);
    assert.equal(settingsApi.extractSiteHost('chrome-extension://abcdef/popup.html'), null);
    assert.equal(settingsApi.extractSiteHost('https://chromewebstore.google.com/detail/xyz'), null);
    assert.equal(settingsApi.extractSiteHost('https://chrome.google.com/webstore/detail/xyz'), null);
    assert.equal(settingsApi.extractSiteHost('file:///C:/test.html'), null);
  });

  it('rejects malformed exception patterns', () => {
    assert.equal(settingsApi.validatePattern('').ok, false);
    assert.equal(settingsApi.validatePattern('bad host name').ok, false);
    assert.equal(settingsApi.validatePattern('chrome://settings').ok, false);
    assert.equal(settingsApi.validatePattern('*.https://example.com').ok, false);
    assert.equal(settingsApi.validatePattern('example.com:abc').ok, false);
    assert.equal(settingsApi.validatePattern('foo:bar:baz').ok, false);
    assert.equal(settingsApi.validatePattern('foo]').ok, false);
    assert.deepEqual(settingsApi.validatePattern('https://www.reddit.com/r/js'), {
      ok: true,
      pattern: 'reddit.com',
    });
  });

  it('freezes DEFAULT_SETTINGS deeply and validates import JSON shapes', () => {
    assert.equal(Object.isFrozen(settingsApi.DEFAULT_SETTINGS), true);
    assert.equal(Object.isFrozen(settingsApi.DEFAULT_SETTINGS.exceptions), true);
    assert.equal(Object.isFrozen(settingsApi.DEFAULT_SETTINGS.forceDark), true);
    assert.equal(settingsApi.hasValidImportShape({}), false);
    assert.equal(settingsApi.hasValidImportShape({ foo: 'bar' }), false);
    assert.equal(settingsApi.hasValidImportShape([]), false);
    assert.equal(settingsApi.hasValidImportShape({ exceptions: ['a.com'] }), true);
  });
});

describe('pattern matching & site mode rules', () => {
  it('matches exact hosts (ignoring www.) and wildcard subdomains', () => {
    assert.equal(settingsApi.matchesPattern('www.example.com', 'example.com'), true);
    assert.equal(settingsApi.matchesPattern('docs.example.com', 'example.com'), false);
    assert.equal(settingsApi.matchesPattern('docs.example.com', '*.example.com'), true);
    assert.equal(settingsApi.matchesPattern('a.b.example.com', '*.example.com'), true);
    assert.equal(settingsApi.matchesPattern('example.com', '*.example.com'), true);
    assert.equal(settingsApi.matchesPattern('notexample.com', '*.example.com'), false);
  });

  it('prioritizes exceptions over forceDark and transitions cleanly', () => {
    const base = settingsApi.sanitizeSettings({
      exceptions: ['example.com'],
      forceDark: ['example.com', 'news.site'],
    });
    assert.equal(settingsApi.getSiteMode(base, 'example.com'), 'light');
    assert.equal(settingsApi.getSiteMode(base, 'news.site'), 'dark');
    assert.equal(settingsApi.getSiteMode(base, 'other.site'), 'auto');

    const toDark = settingsApi.setSiteMode(base, 'example.com', 'dark');
    assert.equal(settingsApi.getSiteMode(toDark, 'example.com'), 'dark');
    assert.deepEqual(toDark.exceptions, []);

    const toggled = settingsApi.toggleSiteException(toDark, 'example.com');
    assert.equal(settingsApi.getSiteMode(toggled, 'example.com'), 'light');

    const toggledOff = settingsApi.toggleSiteException(toggled, 'example.com');
    assert.equal(settingsApi.getSiteMode(toggledOff, 'example.com'), 'auto');
  });

  it('removes matching wildcard when explicitly resetting a matched subdomain', () => {
    const s = settingsApi.sanitizeSettings({ exceptions: ['*.example.com'] });
    assert.equal(settingsApi.getSiteMode(s, 'docs.example.com'), 'light');
    const updated = settingsApi.setSiteMode(s, 'docs.example.com', 'auto');
    assert.equal(settingsApi.getSiteMode(updated, 'docs.example.com'), 'auto');
    assert.deepEqual(updated.exceptions, []);
  });

  it('sanitizes and clamps numeric settings and deduplicates lists', () => {
    const s = settingsApi.sanitizeSettings({
      enabled: 'yes',
      exceptions: ['WWW.B.com', 'b.com', 'a.com', ''],
      forceDark: null,
      brightness: 999,
      contrast: 10,
      warmth: 85,
    });
    assert.equal(s.enabled, true);
    assert.deepEqual(s.exceptions, ['a.com', 'b.com']);
    assert.deepEqual(s.forceDark, []);
    assert.equal(s.brightness, 115);
    assert.equal(s.contrast, 85);
    assert.equal(s.warmth, 40);
  });
});

describe('anti-flash match pattern builders', () => {
  it('converts hosts, wildcards, localhost, and IPs to valid MV3 match patterns', () => {
    assert.deepEqual(settingsApi.hostPatternToMatchPatterns('example.com'), [
      '*://example.com/*',
      '*://www.example.com/*',
    ]);
    assert.deepEqual(settingsApi.hostPatternToMatchPatterns('www.example.com'), [
      '*://example.com/*',
      '*://www.example.com/*',
    ]);
    assert.deepEqual(settingsApi.hostPatternToMatchPatterns('*.example.com'), [
      '*://*.example.com/*',
    ]);
    assert.deepEqual(settingsApi.hostPatternToMatchPatterns('localhost'), ['*://localhost/*']);
    assert.deepEqual(settingsApi.hostPatternToMatchPatterns('127.0.0.1'), ['*://127.0.0.1/*']);
    assert.deepEqual(settingsApi.hostPatternToMatchPatterns('[::1]'), []);
  });

  it('excludes exceptions and fresh cached native-dark hosts while honoring forceDark', () => {
    const now = 1_700_000_000_000;
    const settings = settingsApi.sanitizeSettings({
      exceptions: ['docs.example.com', '*.safe.org'],
      forceDark: ['forced.dev', '*.override.io'],
    });
    const cache = {
      'github.com': { isDark: true, ts: now - 1000 },
      'light.com': { isDark: false, ts: now - 1000 },
      'expired.dark': { isDark: true, ts: now - 8 * 24 * 60 * 60 * 1000 },
      'forced.dev': { isDark: true, ts: now - 1000 },
      'app.override.io': { isDark: true, ts: now - 1000 },
    };

    const excludes = settingsApi.buildAntiFlashExcludeMatches(settings, cache, now);
    assert.deepEqual(excludes, [
      '*://*.safe.org/*',
      '*://docs.example.com/*',
      '*://github.com/*',
      '*://www.docs.example.com/*',
      '*://www.github.com/*',
    ]);
  });
});
