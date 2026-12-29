/**
 * Pure logic for the spectrum lanes: bytes from the loader → pixels (grayscale spectrogram)
 * and a peak envelope. See SpectrumResult in ./types for the data layout.
 */

/** 0–255 level → gray, with a curve that keeps quiet passages dark and lets loud bands stand out. */
export function grayLut(gamma = 1.6): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256)
  for (let v = 0; v < 256; v++) lut[v] = Math.round(255 * (v / 255) ** gamma)
  return lut
}

/**
 * RGBA pixels of a `buckets` × `bands` image: one column per bucket, low frequencies at the bottom.
 * Missing data (short array) stays black.
 */
export function spectrumPixels(data: Uint8Array, buckets: number, bands: number, lut: Uint8ClampedArray): Uint8ClampedArray<ArrayBuffer> {
  const px = new Uint8ClampedArray(buckets * bands * 4)
  const row = 1 + bands
  for (let x = 0; x < buckets; x++) {
    for (let b = 0; b < bands; b++) {
      const i = x * row + 1 + b
      const g = i < data.length ? lut[data[i]!]! : 0
      const o = ((bands - 1 - b) * buckets + x) * 4
      px[o] = g
      px[o + 1] = g
      px[o + 2] = g
      px[o + 3] = 255
    }
  }
  return px
}

/** Peak level of each bucket, on [0, 1]. */
export function peaksOf(data: Uint8Array, buckets: number, bands: number): Float32Array {
  const out = new Float32Array(buckets)
  const row = 1 + bands
  for (let x = 0; x < buckets; x++) out[x] = (data[x * row] ?? 0) / 255
  return out
}
