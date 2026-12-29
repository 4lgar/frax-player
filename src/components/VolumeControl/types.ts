import { FRAX_THEME } from '@/theme'

/** One fader. */
export interface VolumeChannel {
  /** Key in the v-model record. */
  id: string
  /** Shown above the fader (uppercase). */
  label: string
}

/** Volumes in dB, by channel id. A missing id is 0 dB. */
export type Volumes = Record<string, number>

export interface VolumeControlColors {
  /** Background. */
  face: string
  /** Fader groove. */
  surface: string
  /** Labels, filled part, knob. */
  ink: string
  /** Values, graduations. */
  muted: string
}

/** FRAX black & white (see src/theme.ts). */
export const DEFAULT_COLORS: VolumeControlColors = {
  face: FRAX_THEME.black,
  surface: FRAX_THEME.line,
  ink: FRAX_THEME.ink,
  muted: FRAX_THEME.muted,
}

/** The two tracks of the FRAX player. */
export const DEFAULT_CHANNELS: VolumeChannel[] = [
  { id: 'ambiance', label: 'Ambiance' },
  { id: 'line', label: 'Line' },
]
