/**
 * FRAX design tokens shared by all components (constants only, no state).
 * Components merge these into their own DEFAULT_COLORS and expose them as props.
 */
export const FRAX_THEME = {
  /** Background, faces, windows. */
  black: '#000000',
  /** Case / surfaces / rings. */
  surface: '#161616',
  /** Main ink: text, hands, active elements. */
  ink: '#ffffff',
  /** Secondary text and controls at rest (they turn `ink` on hover). */
  muted: '#7c7c7c',
  /** Discreet marks: segments, separators, inactive data. */
  line: '#4d4d4d',
  /** Josefin Slab 700 — loaded by index.html, never by components. */
  fontFamily: "'Josefin Slab', 'Rockwell', serif",
} as const
