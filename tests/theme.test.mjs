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
    assert.doesNotMatch(defaultCss, /hue-rotate/);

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
});
