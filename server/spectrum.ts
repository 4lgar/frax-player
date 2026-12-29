/**
 * Spectrum analysis, pure (no I/O): mono float samples in, one row per bucket out.
 * A row is `1 + BANDS` bytes: the peak level, then BANDS log-spaced band levels from low to high,
 * all dB-scaled to 0–255 (0 = silence). Same layout as the client's SpectrumResult.
 */

/** Analysis sample rate: decoded mono at 16 kHz is plenty to see the music (bands up to 8 kHz). */
export const ANALYSIS_RATE = 16_000
export const BANDS = 32
export const ROW = 1 + BANDS
const LOW_HZ = 30
const FFT_MAX = 2048
/** Spectra averaged per bucket (evenly spread windows). */
const WINDOWS = 4
const BAND_FLOOR_DB = -90
const PEAK_FLOOR_DB = -60

/** In-place radix-2 complex FFT (`re.length` must be a power of two). */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j]!, re[i]!]
      ;[im[i], im[j]] = [im[j]!, im[i]!]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const xr = re[b]! * cr - im[b]! * ci
        const xi = re[b]! * ci + im[b]! * cr
        re[b] = re[a]! - xr
        im[b] = im[a]! - xi
        re[a] = re[a]! + xr
        im[a] = im[a]! + xi
        const t = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = t
      }
    }
  }
}

/** FFT bin ranges [from, to) of the bands, log-spaced from LOW_HZ to Nyquist; each band has ≥ 1 bin. */
export function bandBins(fftSize: number, sampleRate = ANALYSIS_RATE, bands = BANDS): [number, number][] {
  const nyquist = sampleRate / 2
  const hzPerBin = sampleRate / fftSize
  const out: [number, number][] = []
  let prev = Math.max(1, Math.floor(LOW_HZ / hzPerBin))
  for (let b = 1; b <= bands; b++) {
    const hz = LOW_HZ * (nyquist / LOW_HZ) ** (b / bands)
    const to = Math.max(prev + 1, Math.min(fftSize / 2, Math.round(hz / hzPerBin)))
    out.push([prev, to])
    prev = to
  }
  return out
}

const toByte = (db: number, floor: number) => Math.round(Math.min(1, Math.max(0, (db - floor) / -floor)) * 255)

/** Smallest power of two ≥ n, within [256, FFT_MAX]. */
export function fftSizeFor(bucketSamples: number): number {
  let n = 256
  while (n < bucketSamples && n < FFT_MAX) n <<= 1
  return n
}

/**
 * Cuts a stream of samples into buckets of `bucketSamples` (may be fractional) and analyses each.
 * Feed it with `push`, then `end` for the last partial bucket; rows arrive through `onRow`.
 */
export class SpectrumAnalyzer {
  private readonly bucket: number
  private readonly size: number
  private readonly bins: [number, number][]
  private readonly hann: Float64Array
  private readonly re: Float64Array
  private readonly im: Float64Array
  private buf: Float32Array
  private fill = 0
  private index = 0
  private readonly onRow: (row: Uint8Array, index: number) => void

  constructor(bucketSamples: number, onRow: (row: Uint8Array, index: number) => void) {
    this.bucket = bucketSamples
    this.onRow = onRow
    this.size = fftSizeFor(bucketSamples)
    this.bins = bandBins(this.size)
    this.hann = new Float64Array(this.size).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (this.size - 1)))
    this.re = new Float64Array(this.size)
    this.im = new Float64Array(this.size)
    this.buf = new Float32Array(Math.ceil(bucketSamples) + 1)
  }

  push(samples: Float32Array): void {
    let i = 0
    while (i < samples.length) {
      const need = this.needed()
      const take = Math.min(need - this.fill, samples.length - i)
      this.buf.set(samples.subarray(i, i + take), this.fill)
      this.fill += take
      i += take
      if (this.fill >= need) this.flush(need)
    }
  }

  end(): void {
    if (this.fill > 0) this.flush(this.fill)
  }

  /** Samples in the current bucket (fractional bucket lengths are spread over the stream). */
  private needed(): number {
    return Math.round((this.index + 1) * this.bucket) - Math.round(this.index * this.bucket)
  }

  private flush(count: number): void {
    const row = analyze(this.buf.subarray(0, count), this.size, this.bins, this.hann, this.re, this.im)
    this.onRow(row, this.index++)
    this.fill = 0
  }
}

function analyze(
  samples: Float32Array,
  size: number,
  bins: [number, number][],
  hann: Float64Array,
  re: Float64Array,
  im: Float64Array,
): Uint8Array {
  const row = new Uint8Array(ROW)
  let peak = 0
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]!))
  row[0] = toByte(20 * Math.log10(peak || 1e-9), PEAK_FLOOR_DB)

  const power = new Float64Array(size / 2)
  const windows = samples.length >= size ? Math.min(WINDOWS, Math.floor(samples.length / size)) : 1
  const stride = windows > 1 ? (samples.length - size) / (windows - 1) : 0
  // Hann window: a full-scale sine reads 0 dB (amplitude gain 1/2, |X| = A·N/4).
  const norm = 1 / ((size / 4) ** 2 * windows)
  for (let w = 0; w < windows; w++) {
    const at = Math.round(w * stride)
    for (let i = 0; i < size; i++) {
      re[i] = (samples[at + i] ?? 0) * hann[i]!
      im[i] = 0
    }
    fft(re, im)
    for (let k = 0; k < size / 2; k++) power[k]! += (re[k]! ** 2 + im[k]! ** 2) * norm
  }
  bins.forEach(([from, to], b) => {
    // Strongest bin of the band, so a tone reads the same whatever the band width.
    let strongest = 0
    for (let k = from; k < to; k++) strongest = Math.max(strongest, power[k]!)
    row[1 + b] = toByte(10 * Math.log10(strongest || 1e-12), BAND_FLOOR_DB)
  })
  return row
}

/** Combines rows `[from, to)` of a per-second table into `buckets` rows (max of each value). */
export function aggregate(table: Uint8Array, from: number, to: number, buckets: number): Uint8Array {
  const rows = table.length / ROW
  const out = new Uint8Array(buckets * ROW)
  const span = (to - from) / buckets
  for (let x = 0; x < buckets; x++) {
    const r0 = Math.max(0, Math.floor(from + x * span))
    const r1 = Math.min(rows, Math.max(r0 + 1, Math.ceil(from + (x + 1) * span)))
    for (let r = r0; r < r1; r++) {
      for (let c = 0; c < ROW; c++) {
        const v = table[r * ROW + c]!
        if (v > out[x * ROW + c]!) out[x * ROW + c] = v
      }
    }
  }
  return out
}
