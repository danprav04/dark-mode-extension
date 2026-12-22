import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const color = require('../src/core/color.js');

describe('color parsing', () => {
  it('parses hex formats (#rgb, #rgba, #rrggbb, #rrggbbaa)', () => {
    assert.deepEqual(color.parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
    assert.deepEqual(color.parseColor('#0d1117'), { r: 13, g: 17, b: 23, a: 1 });
    const shortAlpha = color.parseColor('#0008');
    assert.equal(shortAlpha.r, 0);
    assert.ok(Math.abs(shortAlpha.a - 0x88 / 255) < 0.005);
    const fullAlpha = color.parseColor('#ff0080cc');
    assert.equal(fullAlpha.r, 255);
    assert.equal(fullAlpha.g, 0);
    assert.equal(fullAlpha.b, 128);
    assert.ok(Math.abs(fullAlpha.a - 0xcc / 255) < 0.005);
  });

  it('parses rgb/rgba comma and CSS Color 4 space syntax', () => {
    assert.deepEqual(color.parseColor('rgb(18, 19, 24)'), { r: 18, g: 19, b: 24, a: 1 });
    assert.deepEqual(color.parseColor('rgba(255, 255, 255, 0.5)'), { r: 255, g: 255, b: 255, a: 0.5 });
    assert.deepEqual(color.parseColor('rgb(10 20 30 / 40%)'), { r: 10, g: 20, b: 30, a: 0.4 });
    assert.deepEqual(color.parseColor('rgb(100%, 0%, 50%)'), { r: 255, g: 0, b: 127.5, a: 1 });
  });

  it('parses hsl/hsla, color(srgb), oklab, and oklch', () => {
    const darkHsl = color.parseColor('hsl(220 15% 10%)');
    assert.ok(color.luminance(darkHsl) < 0.05);

    const srgbWhite = color.parseColor('color(srgb 1 1 1)');
    assert.ok(color.luminance(srgbWhite) > 0.99);

    const darkOklch = color.parseColor('oklch(0.18 0.02 260)');
    assert.ok(color.luminance(darkOklch) < 0.05);

    const lightOklch = color.parseColor('oklch(0.97 0.005 90)');
    assert.ok(color.luminance(lightOklch) > 0.9);

    const midOklab = color.parseColor('oklab(0.5 0 0 / 0.8)');
    assert.ok(Math.abs(midOklab.a - 0.8) < 0.001);
    assert.ok(midOklab.r > 80 && midOklab.r < 120);
  });

  it('handles named colors, transparent, and invalid input', () => {
    assert.deepEqual(color.parseColor('transparent'), { r: 0, g: 0, b: 0, a: 0 });
    assert.deepEqual(color.parseColor('white'), { r: 255, g: 255, b: 255, a: 1 });
    assert.equal(color.parseColor('not-a-color'), null);
    assert.equal(color.parseColor(''), null);
    assert.equal(color.parseColor(null), null);
  });
});

describe('color math helpers', () => {
  it('composites semi-transparent foreground over background', () => {
    const blackHalf = { r: 0, g: 0, b: 0, a: 0.5 };
    const white = { r: 255, g: 255, b: 255, a: 1 };
    const blended = color.composite(blackHalf, white);
    assert.ok(Math.abs(blended.r - 127.5) < 0.01);
    assert.equal(blended.a, 1);
  });

  it('computes WCAG relative luminance and hex conversion', () => {
    assert.equal(color.luminance({ r: 0, g: 0, b: 0, a: 1 }), 0);
    assert.ok(Math.abs(color.luminance({ r: 255, g: 255, b: 255, a: 1 }) - 1) < 1e-6);
    assert.equal(color.isDark({ r: 13, g: 17, b: 23, a: 1 }), true);
    assert.equal(color.isDark({ r: 248, g: 249, b: 250, a: 1 }), false);
    assert.equal(color.rgbToHex({ r: 13, g: 17, b: 23, a: 1 }), '#0d1117');
  });

  it('extracts and averages gradient stops', () => {
    const stops = color.extractGradientColors('linear-gradient(180deg, #0b0d17 0%, rgb(20, 23, 38) 100%)');
    assert.equal(stops.length, 2);
    const avg = color.averageColors(stops);
    assert.ok(color.luminance(avg) < 0.02);
    assert.deepEqual(color.extractGradientColors('url(bg.jpg)'), []);
  });

  it('computes medians accurately', () => {
    assert.equal(color.median([5, 1, 9]), 5);
    assert.equal(color.median([1, 2, 3, 4]), 2.5);
    assert.equal(color.median([]), null);
  });
});
