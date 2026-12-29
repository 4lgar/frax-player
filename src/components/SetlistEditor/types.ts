import { FRAX_THEME } from '@/theme'

export type { Artist, DateInput } from '../ClockTransport/types'

/** Visible part of the recording, in seconds since the start. */
export interface TimeView {
  start: number
  end: number
}

/** One spectrum lane (an audio track). */
export interface SpectrumLane {
  id: string
  label: string
}

export interface SpectrumRequest {
  lane: string
  /** Seconds since the start of the recording. */
  from: number
  to: number
  /** Number of columns wanted (≈ the lane width in px). */
  buckets: number
  signal: AbortSignal
}

/**
 * `data` holds `buckets` rows of `1 + bands` bytes: the peak level, then the band levels from
 * low to high frequencies, all on 0–255 (dB scaled, 0 = silence).
 */
export type SpectrumResult =
  | { status: 'ready'; bands: number; data: Uint8Array }
  | { status: 'pending'; progress: number }

/** Provided by the host page (fetches the server analysis). */
export type SpectrumLoader = (req: SpectrumRequest) => Promise<SpectrumResult>

export interface SetlistEditorColors {
  /** Background, lanes. */
  face: string
  /** Toolbar, inspector, empty set lane. */
  surface: string
  /** Text, playhead, selection. */
  ink: string
  /** Secondary text, ticks. */
  muted: string
  /** Separators. */
  line: string
}

/** FRAX black & white (see src/theme.ts). Only the sets carry colors. */
export const DEFAULT_COLORS: SetlistEditorColors = {
  face: FRAX_THEME.black,
  surface: FRAX_THEME.surface,
  ink: FRAX_THEME.ink,
  muted: FRAX_THEME.muted,
  line: FRAX_THEME.line,
}

/** Set colors readable on black, assigned in turn to new sets. */
export const SET_PALETTE = [
  '#e4572e',
  '#f3a712',
  '#e9d758',
  '#76b041',
  '#2ec4b6',
  '#3a86ff',
  '#8f5cf7',
  '#ff5d8f',
  '#c9a27e',
  '#9aa5b1',
]

export const DEFAULT_LANES: SpectrumLane[] = [
  { id: 'line', label: 'Line' },
  { id: 'ambiance', label: 'Ambiance' },
]
