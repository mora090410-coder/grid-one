import { createRequire } from 'node:module';

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
}

/** The locked Playwright distribution already exports its bundled PNG decoder. */
const { PNG } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle') as {
  PNG: { sync: { read: (bytes: Buffer) => RgbaImage } };
};

export const decodeScreenshot = (bytes: Buffer): RgbaImage => PNG.sync.read(bytes);

/** Scoped to the reduced-motion homepage's measured 8-bit compositor variance. */
export function compareHomepageRaster(expected: RgbaImage, actual: RgbaImage) {
  const dimensionsMatch = expected.width === actual.width
    && expected.height === actual.height
    && expected.data.length === expected.width * expected.height * 4
    && actual.data.length === actual.width * actual.height * 4;
  let changedPixels = 0, maxRgbDelta = 0, alphaChanges = 0;
  if (dimensionsMatch) {
    for (let i = 0; i < expected.data.length; i += 4) {
      const delta = Math.max(
        Math.abs(expected.data[i] - actual.data[i]),
        Math.abs(expected.data[i + 1] - actual.data[i + 1]),
        Math.abs(expected.data[i + 2] - actual.data[i + 2]),
      );
      const alphaChanged = expected.data[i + 3] !== actual.data[i + 3];
      if (delta || alphaChanged) changedPixels++;
      if (alphaChanged) alphaChanges++;
      maxRgbDelta = Math.max(maxRgbDelta, delta);
    }
  }
  return {
    matches: dimensionsMatch && changedPixels <= 32 && maxRgbDelta <= 1 && alphaChanges === 0,
    dimensionsMatch, changedPixels, maxRgbDelta, alphaChanges,
  };
}
