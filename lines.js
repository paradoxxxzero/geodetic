// Shared factory for the fat lines (Line2). LineMaterial.linewidth is in
// screen pixels, but only once its resolution uniform matches the canvas, so
// every material is stamped at creation and re-stamped on resize by
// syncLineResolution() in render.js.
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial'

// Screen-space width of links and box borders.
export const LINE_WIDTH = 3

export const createLineMaterial = (color, options = {}) => {
  const material = new LineMaterial({
    color,
    linewidth: LINE_WIDTH,
    ...options,
  })
  material.resolution.set(window.innerWidth, window.innerHeight)
  return material
}
