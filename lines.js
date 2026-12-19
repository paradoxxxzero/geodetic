// Stroke state and material factory shared by links, box borders and the
// drag previews. Strokes are world-space ribbons (see ribbon.js), so the
// width is in world units and scales with zoom like the geometry it
// outlines; the material is a plain unlit mesh material drawn above the
// backdrop in the transparent pass.
import { Color, DoubleSide, MeshBasicMaterial } from 'three'

// World units per stroke half-width... the slider sets the full width; the
// default reads as a few pixels at the default camera distance.
export const LINE_WIDTH_DEFAULT = 0.01
let lineWidth = LINE_WIDTH_DEFAULT

export const setLineWidth = value => {
  lineWidth = value
}
export const getLineWidth = () => lineWidth

export const createStrokeMaterial = (color, options = {}) =>
  new MeshBasicMaterial({
    color: new Color(color),
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: DoubleSide,
    ...options,
  })
