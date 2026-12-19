// Stroke state and material factory shared by links, box borders and the
// drag previews. Strokes are world-space ribbons (see ribbon.js), so the
// width is in world units and scales with zoom like the geometry it
// outlines; the material is a plain unlit solid drawn above the backdrop in
// the transparent pass.
import { hexToRgb } from './gl/color'

// World units per stroke half-width... the slider sets the full width; the
// default reads as a few pixels at the default camera distance.
export const LINE_WIDTH_DEFAULT = 0.01
let lineWidth = LINE_WIDTH_DEFAULT

export const setLineWidth = value => {
  lineWidth = value
}
export const getLineWidth = () => lineWidth

// A solid-colour material. `color` is a hex number/string (used as-is, sRGB);
// `options.opacity` sets the alpha.
export const createStrokeMaterial = (color, options = {}) => ({
  type: 'solid',
  color: [...hexToRgb(color), options.opacity ?? 1],
})
