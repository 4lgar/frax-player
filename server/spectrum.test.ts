// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { aggregate, ANALYSIS_RATE, bandBins, BANDS, fft, fftSizeFor, ROW, SpectrumAnalyzer } from './spectrum.ts'

const sine = (hz: number, seconds: number, amp = 1) =>
  Float32Array.from({ length: Math.round(seconds * ANALYSIS_RATE) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / ANALYSIS_RATE))

function rows(samples: Float32Array, bucketSamples: number): Uint8Array[] {
  const out: Uint8Array[] = []
  const a = new SpectrumAnalyzer(bucketSamples, (r) => out.push(r))
  // feed in odd-sized chunks, like a pipe would
  for (let i = 0; i < samples.length; i += 7919) a.push(samples.subarray(i, i + 7919))
  a.end()
  return out
}

describe('fft', () => {
  it('puts a pure tone in its bin', () => {
    const n = 64
    const re = Float64Array.from({ length: n }, (_, i) => Math.cos((2 * Math.PI * 5 * i) / n))
    const im = new Float64Array(n)
    fft(re, im)
    expect(re[5]).toBeCloseTo(n / 2)
    expect(Math.hypot(re[6]!, im[6]!)).toBeLessThan(1e-9)
  })
})

describe('bands', () => {
  it('are contiguous, log-spaced, never empty', () => {
    const bins = bandBins(2048)
    expect(bins).toHaveLength(BANDS)
    bins.forEach(([a, b], i) => {
      expect(b).toBeGreaterThan(a)
      if (i) expect(a).toBe(bins[i - 1]![1])
    })
    expect(bins.at(-1)![1]).toBe(1024)
    expect(fftSizeFor(16000)).toBe(2048)
    expect(fftSizeFor(300)).toBe(512)
  })
})

describe('SpectrumAnalyzer', () => {
  it('one row per bucket: a 1 kHz tone lights its band at ~0 dB, silence is 0', () => {
    const r = rows(Float32Array.of(...sine(1000, 2), ...new Float32Array(ANALYSIS_RATE)), ANALYSIS_RATE)
    expect(r).toHaveLength(3)
    const bins = bandBins(2048)
    const band = bins.findIndex(([a, b]) => 1000 / (ANALYSIS_RATE / 2048) >= a && 1000 / (ANALYSIS_RATE / 2048) < b)
    expect(r[0]![1 + band]).toBeGreaterThan(245)
    expect(r[0]![0]).toBe(255) // full-scale peak
    expect(r[0]![1]).toBeLessThan(r[0]![1 + band]! - 80) // lowest band far below
    expect(Array.from(r[2]!).every((v) => v === 0)).toBe(true)
  })

  it('a quieter tone reads lower; fractional buckets keep the total length', () => {
    const loud = rows(sine(440, 1), ANALYSIS_RATE)[0]!
    const quiet = rows(sine(440, 1, 0.01), ANALYSIS_RATE)[0]!
    expect(quiet[0]!).toBeLessThan(loud[0]! - 100)
    expect(rows(new Float32Array(ANALYSIS_RATE), ANALYSIS_RATE / 3.5)).toHaveLength(4) // 3.5 buckets → 4 rows
  })
})

describe('aggregate', () => {
  it('takes the max of the rows in each bucket', () => {
    const table = new Uint8Array(4 * ROW)
    table[0] = 10
    table[1 * ROW] = 50
    table[3 * ROW + 1] = 99
    const out = aggregate(table, 0, 4, 2)
    expect(out.length).toBe(2 * ROW)
    expect([out[0], out[ROW + 1]]).toEqual([50, 99])
    // more buckets than rows: rows repeat
    expect(Array.from(aggregate(table, 0, 2, 4)).filter((_, i) => i % ROW === 0)).toEqual([10, 10, 50, 50])
  })
})
