import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const theme = require('../src/content/theme.js');

describe('theme filter & CSS builder', () => {
  it('preserves full monotonic shadow/highlight detail under 8-bit clamping without clipping', () => {
    const p = theme.INVERT_AMOUNT;
    const clamp8 = (x) => Math.min(255, Math.max(0, x));
    const inv = (x, amount) => clamp8(127.5 + (1 - 2 * amount) * (x - 127.5));

    const out = [0, 10, 20, 128, 235, 245, 255].map((x) => inv(inv(x, 1), p));
    // Every distinct input level must remain strictly separated (zero crushed bands).
    for (let i = 1; i < out.length; i++) {
      assert.ok(out[i] > out[i - 1], `Expected monotonic increase at idx ${i}: ${out[i - 1]} -> ${out[i]}`);
    }
    assert.ok(out[0] >= 18 && out[0] <= 23);
    assert.ok(out[out.length - 1] >= 232 && out[out.length - 1] <= 237);
    assert.equal(theme.buildMediaFilter(), 'invert(1) hue-rotate(180deg)');
  });

  it('builds minimal default filter and appends optional tuning only when adjusted', () => {
    assert.equal(theme.buildRootFilter({ brightness: 100, contrast: 100, warmth: 0 }), 'invert(0.92) hue-rotate(180deg)');
    assert.equal(
      theme.buildRootFilter({ brightness: 95, contrast: 105, warmth: 15 }),
      'invert(0.92) hue-rotate(180deg) brightness(95%) contrast(105%) sepia(15%)',
    );
  });

  it('generates @media screen/print CSS with scrollbar, UA text guard, QR, maps, selection, and logo rules', () => {
    const css = theme.buildThemeCss({ brightness: 100, contrast: 100, warmth: 0 });
    assert.match(css, /@media screen/);
    assert.match(css, /@media print/);
    assert.match(css, /:not\(:has\(:fullscreen\)\)/);
    assert.match(css, /color-scheme:\s*dark\s*!important;/);
    assert.match(css, /:where\(html\[data-autodark="on"\]:not\(:has\(:fullscreen\)\)\)\s*\{\s*color:\s*#000000;/);
    assert.match(css, /data-autodark-fill="1"\]:not\(:has\(:fullscreen\)\)/);
    assert.match(css, /::selection/);
    assert.match(css, /input\[type="image"\]/);
    assert.match(css, /google\.com\/maps\/embed/);
    assert.match(css, /challenges\.cloudflare\.com/);
    assert.match(css, /qrcode/i);
    assert.match(css, /data-autodark-mono-logo="1"/);
    assert.match(css, /filter: none !important;/);
    assert.doesNotMatch(css, /picture > img/);
  });

  it('distinguishes raster CSS backgrounds (including quoted parens, multi-layer, image-set) from SVGs', () => {
    assert.equal(theme.isRasterBackgroundUrl('url("https://cdn.site/hero.jpg")'), true);
    assert.equal(theme.isRasterBackgroundUrl('url("https://cdn.site/photo (1).webp")'), true);
    assert.equal(theme.isRasterBackgroundUrl('url("data:image/svg+xml,<svg/>"), url("hero.jpg")'), true);
    assert.equal(theme.isRasterBackgroundUrl('image-set("banner.avif" 1x, "banner@2x.avif" 2x)'), true);
    assert.equal(theme.isRasterBackgroundUrl('url(icon.svg)'), false);
    assert.equal(theme.isRasterBackgroundUrl('url("data:image/svg+xml;utf8,<svg/>")'), false);
    assert.equal(theme.isRasterBackgroundUrl('linear-gradient(#fff, #000)'), false);
    assert.equal(theme.isRasterBackgroundUrl('none'), false);
  });

  it('recognizes cover/contain and multi-layer no-repeat backgrounds', () => {
    assert.equal(theme.isNonRepeatingOrCover({ backgroundSize: 'cover', backgroundRepeat: 'repeat' }), true);
    assert.equal(theme.isNonRepeatingOrCover({ backgroundSize: 'contain', backgroundRepeat: 'repeat' }), true);
    assert.equal(theme.isNonRepeatingOrCover({ backgroundSize: 'auto', backgroundRepeat: 'no-repeat, no-repeat' }), true);
    assert.equal(theme.isNonRepeatingOrCover({ backgroundSize: 'auto', backgroundRepeat: 'repeat' }), false);
  });

  it('identifies monochrome dark transparent logos and ignores colorful or opaque images', () => {
    // 100 pixels: 60 transparent, 40 opaque pure black (#000000).
    const darkLogo = new Uint8ClampedArray(100 * 4);
    for (let i = 60; i < 100; i++) {
      darkLogo[i * 4 + 3] = 255;
    }
    assert.equal(theme.isMonochromeDarkLogoPixels(darkLogo), true);

    // 100 pixels: 60 transparent, 40 opaque saturated blue (#0055ff).
    const colorLogo = new Uint8ClampedArray(100 * 4);
    for (let i = 60; i < 100; i++) {
      colorLogo[i * 4 + 1] = 85;
      colorLogo[i * 4 + 2] = 255;
      colorLogo[i * 4 + 3] = 255;
    }
    assert.equal(theme.isMonochromeDarkLogoPixels(colorLogo), false);

    // 100 opaque black pixels (no transparency, e.g. photo/card).
    const opaqueDark = new Uint8ClampedArray(100 * 4);
    for (let i = 0; i < 100; i++) opaqueDark[i * 4 + 3] = 255;
    assert.equal(theme.isMonochromeDarkLogoPixels(opaqueDark), false);
  });
});
