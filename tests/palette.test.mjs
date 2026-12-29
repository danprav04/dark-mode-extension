import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const color = require('../src/core/color.js');
const palette = require('../src/core/palette.js');

describe('dynamic HSL palette transformations', () => {
  it('maps white and tinted off-whites to neutral obsidian surfaces without plum/green casts', () => {
    const pureWhite = palette.transformBackground(color.parseColor('#ffffff'));
    assert.ok(pureWhite);
    const whiteLum = color.luminance(color.parseColor(pureWhite));
    assert.ok(whiteLum < 0.02, `Expected obsidian for #ffffff, got ${pureWhite}`);

    const greenTint = palette.transformBackground(color.parseColor('#f0f5f1'));
    assert.ok(greenTint);
    const gParsed = color.parseColor(greenTint);
    const gHsl = palette.rgbToHsl(gParsed);
    assert.ok(gHsl.s < 0.14, `Expected neutral desaturation for #f0f5f1, got ${greenTint} (s=${gHsl.s})`);
  });

  it('preserves dark headers/navbars and saturated small buttons/badges untouched', () => {
    assert.equal(palette.transformBackground(color.parseColor('#155724')), null); // dark green header
    assert.equal(palette.transformBackground(color.parseColor('#003366')), null); // dark navy header
    assert.equal(palette.transformBackground(color.parseColor('#dc2626'), { isSmallInteractive: true }), null); // red notif badge
    assert.equal(palette.transformBackground(color.parseColor('#198754'), { isSmallInteractive: true }), null); // green CTA
    assert.equal(palette.transformBackground(color.parseColor('#ffd43b'), { isSmallInteractive: true }), null); // yellow badge
  });

  it('darkens pastel pink/green large surfaces cleanly into muted dark tones', () => {
    const pastelPink = palette.transformBackground(color.parseColor('#f8c8dc'));
    assert.ok(pastelPink);
    assert.ok(color.luminance(color.parseColor(pastelPink)) < 0.12);
  });

  it('lifts dark text and dark blue links to WCAG AA contrast while preserving white text and yellow-badge text', () => {
    const obsidian = color.parseColor('#131519');
    const bodyText = palette.transformText(color.parseColor('#212529'), obsidian);
    assert.ok(bodyText);
    assert.ok(palette.contrastRatio(color.parseColor(bodyText), obsidian) >= 4.5);

    const blueLink = palette.transformText(color.parseColor('#0a58ca'), obsidian);
    assert.ok(blueLink);
    const linkHsl = palette.rgbToHsl(color.parseColor(blueLink));
    assert.ok(linkHsl.h > 195 && linkHsl.h < 235, `Expected blue hue preserved, got h=${linkHsl.h}`);
    assert.ok(palette.contrastRatio(color.parseColor(blueLink), obsidian) >= 4.5);

    // Already white text on dark header stays untouched.
    assert.equal(palette.transformText(color.parseColor('#ffffff'), color.parseColor('#155724')), null);
    // Dark text on preserved yellow badge stays dark!
    assert.equal(palette.transformText(color.parseColor('#111111'), color.parseColor('#ffd43b')), null);

    // Faint translucent dark text/icons (e.g. rgba(0,0,0,0.35)) lift cleanly with WCAG AA composited contrast.
    const faint = palette.transformText(color.parseColor('rgba(0, 0, 0, 0.35)'), obsidian);
    assert.ok(faint);
    const faintParsed = color.parseColor(faint);
    assert.ok(faintParsed.a >= 0.72, `Expected lifted alpha, got ${faint}`);
    assert.ok(palette.contrastRatio(color.composite(faintParsed, obsidian), obsidian) >= 4.5);
  });

  it('transforms light and pure-black borders while keeping colored borders vibrant', () => {
    const lightGray = palette.transformBorder(color.parseColor('#dee2e6'));
    assert.ok(lightGray);
    assert.ok(color.luminance(color.parseColor(lightGray)) < 0.12);

    const blackBorder = palette.transformBorder(color.parseColor('#000000'));
    assert.ok(blackBorder);
    assert.ok(color.luminance(color.parseColor(blackBorder)) > 0.04);

    assert.equal(palette.transformBorder(color.parseColor('#0969da')), null);
  });

  it('rewrites light CSS gradients and leaves dark gradients untouched', () => {
    const lightGrad = palette.transformGradient('linear-gradient(180deg, #ffffff 0%, #eef2f6 100%)');
    assert.ok(lightGrad);
    assert.ok(!lightGrad.includes('#ffffff'));

    // Multi-layer gradient + url() must darken the gradient while keeping url() verbatim.
    const layered = palette.transformGradient(
      'linear-gradient(180deg, rgba(255, 255, 255, 0.8), rgba(255, 255, 255, 0.15)), url("https://cdn.example.com/bg.png?c=#ffffff")',
    );
    assert.ok(layered);
    assert.doesNotMatch(layered, /255,\s*255,\s*255/);
    assert.match(layered, /url\("https:\/\/cdn\.example\.com\/bg\.png\?c=#ffffff"\)/);

    // Extended light named CSS colors (e.g. gainsboro, azure).
    const namedGrad = palette.transformGradient('linear-gradient(to bottom, gainsboro, transparent)');
    assert.ok(namedGrad);
    assert.doesNotMatch(namedGrad, /gainsboro/i);

    assert.equal(palette.transformGradient('linear-gradient(180deg, #0b0d17 0%, #141726 100%)'), null);
    assert.equal(
      palette.transformGradient('linear-gradient(180deg, rgba(0, 0, 0, 0), rgba(0, 0, 0, 0.6)), url("photo.jpg")'),
      null,
    );
  });

  it('darkens light solid box-shadow hairlines while keeping dark drop shadows and colored rings', () => {
    const hairline = palette.transformBoxShadow('inset 0 -1px 0 rgb(218, 220, 224)');
    assert.ok(hairline);
    assert.doesNotMatch(hairline, /218, 220, 224/);

    const namedShadow = palette.transformBoxShadow('0 0 20px white');
    assert.ok(namedShadow);
    assert.doesNotMatch(namedShadow, /\bwhite\b/i);

    const mixed = palette.transformBoxShadow('rgba(0, 0, 0, 0.2) 0px 2px 6px, rgb(232, 234, 237) 0px 1px 0px inset');
    assert.ok(mixed);
    assert.match(mixed, /rgba\(0, 0, 0, 0\.2\)/);
    assert.doesNotMatch(mixed, /232, 234, 237/);

    assert.equal(palette.transformBoxShadow('rgba(0, 0, 0, 0.35) 0px 4px 12px'), null);
    assert.equal(palette.transformBoxShadow('rgb(26, 115, 232) 0px 0px 0px 2px'), null);
    assert.equal(palette.transformBoxShadow('none'), null);
  });
});
