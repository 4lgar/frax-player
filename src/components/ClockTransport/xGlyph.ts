/**
 * Outline of the "X" of Josefin Slab Bold (FRAX's typeface, SIL Open Font License),
 * in font units (1000 upm, y up). Extracted with fontTools from JosefinSlab[wght] at wght=700.
 */
export const X_GLYPH_PATH =
  'M277 0V79H213Q242 124 271 168.5Q300 213 329 258L342 286Q346 279 349 272Q352 265 356 258L472 79H417V0H659V79H576Q531 148 487 215Q443 282 398 351Q443 418 486 485.5Q529 553 573 621H659V700H417V621H472L360 449L347 422L334 449Q306 492 278 534.5Q250 577 222 621H277V700H35V621H120L292 357L110 79H35V0Z'

/** Crossing point of the diagonals, in font units. */
export const X_GLYPH_CENTER = { x: 345, y: 354 }
/** Perpendicular thickness of a diagonal stroke, in font units. */
export const X_GLYPH_STROKE = 86
/** Distance from the crossing to the inner edge of a serif, along a diagonal, in font units. */
export const X_GLYPH_ARM = 319

/** SVG transform placing the glyph centered on (0, 0) at `scale` (y flipped to screen space). */
export function xGlyphTransform(scale: number): string {
  return `translate(${-X_GLYPH_CENTER.x * scale} ${X_GLYPH_CENTER.y * scale}) scale(${scale} ${-scale})`
}
