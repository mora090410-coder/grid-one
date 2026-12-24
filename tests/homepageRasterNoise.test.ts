import { describe, expect, test } from 'vitest';
import { compareHomepageRaster, type RgbaImage } from '../playwright-tests/helpers/homepageRasterNoise';

function sample(): RgbaImage {
  return { width: 64, height: 1, data: Buffer.alloc(64 * 4, 128) };
}

describe('homepage-only raster noise contract', () => {
  test('accepts identical pixels and at most 32 one-level RGB differences', () => {
    const expected = sample();
    const actual = sample();
    expect(compareHomepageRaster(expected, actual)).toMatchObject({ matches: true, changedPixels: 0 });
    for (let pixel = 0; pixel < 32; pixel++) {
      actual.data[pixel * 4] += 1;
      actual.data[pixel * 4 + 2] -= 1;
    }
    expect(compareHomepageRaster(expected, actual)).toMatchObject({ matches: true, changedPixels: 32, maxRgbDelta: 1, alphaChanges: 0 });
  });

  test('rejects one two-level RGB change rather than hiding it in a pixel allowance', () => {
    const expected = sample();
    const actual = sample();
    actual.data[1] += 2;
    expect(compareHomepageRaster(expected, actual)).toMatchObject({ matches: false, changedPixels: 1, maxRgbDelta: 2 });
  });

  test('rejects 33 one-level RGB changes', () => {
    const expected = sample();
    const actual = sample();
    for (let pixel = 0; pixel < 33; pixel++) actual.data[pixel * 4] += 1;
    expect(compareHomepageRaster(expected, actual)).toMatchObject({ matches: false, changedPixels: 33, maxRgbDelta: 1 });
  });

  test('rejects any alpha change or mismatched dimensions', () => {
    const expected = sample();
    const actual = sample();
    actual.data[3] += 1;
    expect(compareHomepageRaster(expected, actual)).toMatchObject({ matches: false, alphaChanges: 1 });
    expect(compareHomepageRaster(expected, { ...expected, width: 32, height: 2 })).toMatchObject({ matches: false, dimensionsMatch: false });
  });
});
