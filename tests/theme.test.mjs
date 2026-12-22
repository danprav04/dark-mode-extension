import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const theme = require('../src/content/theme.js');

describe('theme filter & CSS builder', () => {
  it('produces exact inverse contrast factor for soft obsidian invert', () => {
    const p = theme.INVERT_AMOUNT;
    const x0 = 0;
    const x255 = 255;

    const inv = (x, amount) => 127.5 + (1 - 2 * amount) * (x - 127.5);
    const contrast = (x, c) => 127.5 + c * (x - 127.5);

    const darkenedWhite = inv(x255, p);
    assert.ok(darkenedWhite > 18 && darkenedWhite < 23, `Expected soft obsidian, got ${darkenedWhite}`);

    const restoredBlack = contrast(inv(inv(x0, p), 1), theme.MEDIA_CONTRAST);
    const restoredWhite = contrast(inv(inv(x255, p), 1), theme.MEDIA_CONTRAST);
    assert.ok(Math.abs(restoredBlack - 0) < 0.05);
    assert.ok(Math.abs(restoredWhite - 255) < 0.05);
  });

  it('builds minimal default filter and appends optional tuning only when adjusted', () => {
    assert.equal(theme.buildRootFilter({ brightness: 100, contrast: 100, warmth: 0 }), 'invert(0.92) hue-rotate(180deg)');
    assert.equal(
      theme.buildRootFilter({ brightness: 95, contrast: 105, warmth: 15 }),
      'invert(0.92) hue-rotate(180deg) brightness(95%) contrast(105%) sepia(15%)',
    );
  });

  it('generates fullscreen-safe CSS with dark scrollbar, black UA text guard, and double-inversion guard', () => {
    const css = theme.buildThemeCss({ brightness: 100, contrast: 100, warmth: 0 });
    assert.match(css, /:not\(:has\(:fullscreen\)\)/);
    assert.match(css, /color-scheme:\s*dark;/);
    assert.match(css, /:where\(html\[data-autodark="on"\]:not\(:has\(:fullscreen\)\)\)\s*\{\s*color:\s*#000000;/);
    assert.match(css, /data-autodark-fill="1"/);
    assert.match(css, /filter: none !important;/);
    assert.match(css, /youtube\.com\/embed/);
  });

  it('distinguishes raster CSS background URLs from gradients and SVGs', () => {
    assert.equal(theme.isRasterBackgroundUrl('url("https://cdn.site/hero.jpg")'), true);
    assert.equal(theme.isRasterBackgroundUrl('url(photo.webp?w=800)'), true);
    assert.equal(theme.isRasterBackgroundUrl('url(icon.svg)'), false);
    assert.equal(theme.isRasterBackgroundUrl('url("data:image/svg+xml;utf8,<svg/>")'), false);
    assert.equal(theme.isRasterBackgroundUrl('linear-gradient(#fff, #000)'), false);
    assert.equal(theme.isRasterBackgroundUrl('none'), false);
  });
});
