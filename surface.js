import { Mesh } from './gl/mesh'
import { gl } from './gl/renderer'
import { hexToRgb, srgbToLinearRgb } from './gl/color'
import { curvature, xy, chartExtent } from './math'
import { canvasColors, canvasTheme } from './theme'

export let surface

// The backdrop is one mesh drawing two aspects: the shaded quadric sheet and
// the coordinate grid, both in a single program so the grid is always perfectly
// aligned with (and drawn on top of) the surface. State lives here; actions/UI
// flip it through the setters below.
// The shaded sheet is on by default (it used to be visible-but-invisible);
// the grid stays opt-in, as it always was.
let surfaceShading = true
let gridEnabled = false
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
// Backdrop mesh resolution. The fragment shader snaps each fragment to the
// exact quadric, so this only sets how much of the surface is rasterised; the
// topology is identical for every curvature, which lets updateSurface() rewrite
// the positions in place instead of rebuilding the mesh on each k change.
const SURFACE_RES = 100

// Fill a position buffer with the quadric sampled over the chart domain (or the
// whole surface of revolution for k > 0). Shared by createSurface() and
// updateSurface() so the two can never drift apart.
const fillSurfacePositions = positions => {
  const res = SURFACE_RES
  if (curvature > 0) {
    // Surface of revolution: x/y radius 1/√k, z radius 1, so every vertex
    // satisfies k(x²+y²)+z²=1. Latitude i, longitude j; the last longitude
    // column coincides with the first, closing the seam.
    const r = 1 / Math.sqrt(curvature)
    for (let i = 0; i < res; i++) {
      const theta = (i / (res - 1)) * Math.PI
      for (let j = 0; j < res; j++) {
        const phi = (j / (res - 1)) * Math.PI * 2
        const at = 3 * (i * res + j)
        positions[at] = r * Math.sin(theta) * Math.cos(phi)
        positions[at + 1] = r * Math.sin(theta) * Math.sin(phi)
        positions[at + 2] = Math.cos(theta)
      }
    }
  } else {
    const extent = chartExtent(curvature)
    for (let i = 0; i < res; i++) {
      for (let j = 0; j < res; j++) {
        const u = ((i / (res - 1)) * 2 - 1) * extent
        const v = ((j / (res - 1)) * 2 - 1) * extent
        const [x, y, z] = xy([u, v])
        const at = 3 * (i * res + j)
        positions[at] = x
        positions[at + 1] = y
        positions[at + 2] = z
      }
    }
  }
}

export const createSurface = () => {
  const res = SURFACE_RES
  const positions = new Float32Array(3 * res * res)
  fillSurfacePositions(positions)

  // Quads between consecutive latitudes/longitudes. i > 0 skips the degenerate
  // pole row; the longitude seam closes on its own because the last column
  // (phi = 2π) coincides with the first (phi = 0).
  const index = []
  for (let i = 0; i < res; i++) {
    for (let j = 0; j < res - 1; j++) {
      if (i > 0) {
        index.push((i - 1) * res + j, i * res + j, (i - 1) * res + j + 1)
        index.push(i * res + j, i * res + j + 1, (i - 1) * res + j + 1)
      }
    }
  }

  surface = new Mesh(gl, { positions, index })
  surface.material = makeMaterial()
  surface.renderOrder = -1
  applySurfaceState()
  return surface
}

// Re-sample the backdrop for the current curvature without reallocating: the
// topology never changes, only the vertex positions and the curvature-driven
// uniforms. Called on every curvature step, so it must stay allocation-free.
export const updateSurface = () => {
  if (!surface) {
    return
  }
  fillSurfacePositions(surface.positionArray)
  surface.setPositions(surface.positionArray)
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
