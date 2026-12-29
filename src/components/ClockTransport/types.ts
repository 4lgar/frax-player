import { FRAX_THEME } from '@/theme'

/** A set on the timeline. `start` / `end` are timestamps (seconds since the recording start). */
export interface Artist {
  name: string
  start: number
  end: number
  /** Optional set color (CSS color), shown on the day ring and in the tracklist. */
  color?: string
}

export type HandName = 'day' | 'hour' | 'minute' | 'second'

export type HandAngles = Record<HandName, number>

/** Date input accepted by the component: Date, ISO string or epoch milliseconds. */
export type DateInput = Date | string | number

export interface ClockColors {
  /** Dial background. */
  face: string
  /** Outer ring holding the day sectors. */
  ring: string
  /** Ticks and numerals. */
  ink: string
  /** Secondary text, minor ticks. */
  muted: string
  dayHand: string
  hourHand: string
  minuteHand: string
  secondHand: string
  /** Artist arcs on the day ring and highlights in the timeline. */
  artist: string
  /** Current artist / active elements. */
  accent: string
}

/** FRAX black & white (see src/theme.ts). Hands are told apart by shape (width, length, tip), not by color. */
export const DEFAULT_COLORS: ClockColors = {
  face: FRAX_THEME.black,
  ring: FRAX_THEME.surface,
  ink: FRAX_THEME.ink,
  muted: FRAX_THEME.muted,
  dayHand: FRAX_THEME.ink,
  hourHand: FRAX_THEME.ink,
  minuteHand: FRAX_THEME.ink,
  secondHand: FRAX_THEME.ink,
  artist: FRAX_THEME.line,
  accent: FRAX_THEME.ink,
}
