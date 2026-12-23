import { Mesh } from './gl/mesh'
import { gl } from './gl/renderer'
import { hexToRgb, srgbToLinearRgb } from './gl/color'
import { curvature, chartExtent } from './math'
import { canvasColors, canvasTheme } from './theme'

export let surface

// The backdrop is one mesh drawing two aspects: the shaded quadric sheet and
// the coordinate grid, both in a single program so the grid is always perfectly
// aligned with (and drawn on top of) the surface. State lives here; actions/UI
// flip it through the setters below.
// Both the shaded sheet and the coordinate grid are on by default, so a fresh
// load shows the curvature the diagram sits on rather than a bare plane.
let surfaceShading = true
let gridEnabled = true
let gridSpacing = 1
// Until the user drags the spacing slider the grid follows the curvature: the
// chart is ~30 units across when hyperbolic but only ~1 when spherical, so a
// single fixed spacing would be dense in one regime and empty in the other.
let spacingAuto = true

// Chart units per grid line, per regime. Hyperbolic/Euclidean charts are wide
// and a unit spacing reads well; the spherical chart is a disk of radius
// chartExtent(c) (1 for c ≥ 1, 1/√c below), so its spacing tracks that radius
// to keep roughly the same number of lines across the disk at every k > 0.
const autoSpacing = c => {
  if (c === 0) {
    return 1
  }
  if (c < 0) {
    return 1
  }
  return chartExtent(c) / 10
}
const effectiveSpacing = () =>
  spacingAuto ? autoSpacing(curvature) : gridSpacing

// Tuning. The headlight sits at the camera, so shading varies with how much
// each patch of the sheet faces the viewer — that gradient is what reveals the
// curvature of the plane instead of a flat wash.
const SHADING_OPACITY = 0.45
const GRID_OPACITY = 0.65
const GRID_WIDTH = 1.4 // grid line half-width in pixels
const AMBIENT = 0.42
const LIGHT = 1.05
const LIGHT_DECAY = 0.35

// xy()/chartOf() scale x/y by √|k| above |k| = 1; the grid uses the same chart
// so its lines land on the same coordinates the diagram is placed in.
const chartScale = c => (c > 1 ? Math.sqrt(c) : 1)

// The backdrop material: uniform state plus the setter the renderer calls each
// draw. Palette hexes are sRGB; they are decoded to linear here so the headlight
// term multiplies them in linear space (as the former Three.js ShaderMaterial
// did), and the linear-shaded result is written straight to the framebuffer.
const makeMaterial = () => {
  const colors = canvasColors[canvasTheme]
  return {
    type: 'surface',
    surfaceColor: srgbToLinearRgb(hexToRgb(colors.surface)),
    gridColor: srgbToLinearRgb(hexToRgb(colors.grid)),
    opacity: 0,
    gridEnabled: 0,
    gridSpacing,
    chartScale: chartScale(curvature),
    gridOpacity: GRID_OPACITY,
    gridWidth: GRID_WIDTH,
    curvature,
    ambient: AMBIENT,
    light: LIGHT,
    lightDecay: LIGHT_DECAY,
    applyUniforms(program) {
      program.setVec3('uSurfaceColor', ...this.surfaceColor)
      program.setVec3('uGridColor', ...this.gridColor)
      program.setFloat('uOpacity', this.opacity)
      program.setFloat('uGridEnabled', this.gridEnabled)
      program.setFloat('uGridSpacing', this.gridSpacing)
      program.setFloat('uChartScale', this.chartScale)
      program.setFloat('uGridOpacity', this.gridOpacity)
      program.setFloat('uGridWidth', this.gridWidth)
      program.setFloat('uCurvature', this.curvature)
      program.setFloat('uAmbient', this.ambient)
      program.setFloat('uLight', this.light)
      program.setFloat('uLightDecay', this.lightDecay)
    },
  }
}

// The backdrop is the quadric k(x²+y²)+z²=1 sampled over the chart domain, so
// it morphs continuously hyperboloid (k<0) -> plane (k=0) -> sphere (k>0).
// chartExtent() keeps the square patch inside the region where xy() is real and
// large enough that the curved sheets still fill the camera's disk.
//
// For k>0 the chart only reaches the upper sheet (xy() returns z >= 0), so a
// chart-sampled backdrop would be a half sphere and orbiting the camera would
// expose the missing lower half. There the whole quadric is instead sampled as
// a surface of revolution, which covers both sheets.
// The backdrop is a single fullscreen triangle; the fragment shader intersects
// the exact quadric per pixel, so there is no tessellation to resample when the
// curvature changes — only the curvature-driven uniforms are refreshed.
const FULLSCREEN_TRIANGLE = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0])

export const createSurface = () => {
  surface = new Mesh(gl, { positions: FULLSCREEN_TRIANGLE, dynamic: false })
  surface.material = makeMaterial()
  surface.renderOrder = -1
  applySurfaceState()
  return surface
}

// Refresh the curvature-driven uniforms after a k change. The geometry is a
// static fullscreen triangle, so there is nothing to rewrite.
export const updateSurface = () => {
  if (!surface) {
    return
  }
  applySurfaceState()
}

// Push the backdrop state into the material. Called on creation and whenever a
// setter runs, so the mesh and its uniforms never drift apart.
const applySurfaceState = () => {
  if (!surface) {
    return
  }
  const material = surface.material
  material.opacity = surfaceShading ? SHADING_OPACITY : 0
  material.gridEnabled = gridEnabled ? 1 : 0
  material.gridSpacing = effectiveSpacing()
  material.chartScale = chartScale(curvature)
  material.curvature = curvature
  // The mesh only needs to rasterise when at least one aspect is visible.
  surface.visible = surfaceShading || gridEnabled
}

// Re-read the canvas palette into the backdrop colours (theme flip).
export const applySurfaceColors = () => {
  if (!surface) {
    return
  }
  const colors = canvasColors[canvasTheme]
  surface.material.surfaceColor = srgbToLinearRgb(hexToRgb(colors.surface))
  surface.material.gridColor = srgbToLinearRgb(hexToRgb(colors.grid))
}

export const setSurfaceShading = enabled => {
  surfaceShading = enabled
  applySurfaceState()
}

export const setGridEnabled = enabled => {
  gridEnabled = enabled
  applySurfaceState()
}

// Dragging the spacing slider pins the spacing; until then (and when a saved
// diagram says so) the grid follows the curvature via autoSpacing().
export const setGridSpacing = (value, auto = false) => {
  gridSpacing = value
  spacingAuto = auto
  applySurfaceState()
}

export const getSurfaceShading = () => surfaceShading
export const getGridEnabled = () => gridEnabled
export const getGridSpacing = () => effectiveSpacing()
export const getGridSpacingAuto = () => spacingAuto
