import { FRAX_THEME } from '@/theme'

export type { Artist, DateInput } from '../ClockTransport/types'

export interface TracklistColors {
  /** Background. */
  face: string
  /** Row hover. */
  surface: string
  /** Main ink, active row background. */
  ink: string
  /** Times, day headers, secondary text. */
  muted: string
}

/** FRAX black & white (see src/theme.ts). The active row is inverted. */
export const DEFAULT_COLORS: TracklistColors = {
  face: FRAX_THEME.black,
  surface: FRAX_THEME.surface,
  ink: FRAX_THEME.ink,
  muted: FRAX_THEME.muted,
}
