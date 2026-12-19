import {
  DoubleSide,
  BufferGeometry,
  BufferAttribute,
  Mesh,
  ShaderMaterial,
  Color,
  UniformsLib,
  UniformsUtils,
} from 'three'
import { curvature, xy, chartExtent } from './math'
import { canvasColors, canvasTheme } from './theme'

export let surface

// The backdrop is one mesh drawing two aspects: the shaded quadric sheet and
// the coordinate grid, both in a single ShaderMaterial so the grid is always
// perfectly aligned with (and drawn on top of) the surface. State lives here;
// actions/UI flip it through the setters below.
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

const vertexShader = /* glsl */ `
  varying vec3 vWorldPosition;
  #include <fog_pars_vertex>
  void main() {
    vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const fragmentShader = /* glsl */ `
  uniform vec3 uSurfaceColor;
  uniform vec3 uGridColor;
  uniform float uOpacity;
  uniform float uGridEnabled;
  uniform float uGridSpacing;
  uniform float uChartScale;
  uniform float uGridOpacity;
  uniform float uGridWidth;
  uniform float uCurvature;
  uniform vec3 uAmbient;
  uniform vec3 uLightColor;
  uniform float uLightDecay;
  varying vec3 vWorldPosition;
  #include <fog_pars_fragment>
  void main() {
    // The interpolated world position lives on triangle chords, so a pattern
    // evaluated from it bends at every mesh edge — grid curves come out as
    // polylines. Intersecting the view ray with the quadric k(x²+y²)+z²=1
    // snaps each fragment to the exact surface point instead, which makes the
    // chart field smooth per fragment at any mesh resolution.
    vec3 origin = cameraPosition;
    vec3 dir = normalize(vWorldPosition - origin);
    float qa = uCurvature * (dir.x * dir.x + dir.y * dir.y) + dir.z * dir.z;
    float qb = 2.0 * (uCurvature * (origin.x * dir.x + origin.y * dir.y) + origin.z * dir.z);
    float qc = uCurvature * (origin.x * origin.x + origin.y * origin.y) + origin.z * origin.z - 1.0;
    vec3 point = vWorldPosition;
    float disc = qb * qb - 4.0 * qa * qc;
    if (disc > 0.0 && abs(qa) > 1e-6) {
      float sq = sqrt(disc);
      float t1 = (-qb - sq) / (2.0 * qa);
      float t2 = (-qb + sq) / (2.0 * qa);
      vec3 p1 = origin + t1 * dir;
      vec3 p2 = origin + t2 * dir;
      // Two roots on closed sheets (k > 0): keep the one the fragment is on.
      vec3 d1 = p1 - vWorldPosition;
      vec3 d2 = p2 - vWorldPosition;
      point = dot(d1, d1) < dot(d2, d2) ? p1 : p2;
    }
    // The sheet is the quadric k(x²+y²)+z²=1, so its normal is the gradient
    // (kx, ky, z) — analytic, independent of triangle winding, and valid for
    // every curvature. Flip it toward the viewer so the headlight below sees
    // the side the camera is on.
    vec3 normal = normalize(vec3(
      uCurvature * point.x,
      uCurvature * point.y,
      point.z
    ));
    // Headlight at the camera: brightness follows how directly each patch
    // faces the viewer, so the curved sheet reads as a curved sheet.
    vec3 toCamera = origin - point;
    float dist = length(toCamera);
    vec3 lightDir = toCamera / max(dist, 1e-4);
    if (dot(normal, lightDir) < 0.0) {
      normal = -normal;
    }
    float ndotl = max(dot(normal, lightDir), 0.0);
    float atten = pow(max(dist, 1e-4), -uLightDecay);
    vec3 color = uSurfaceColor * (uAmbient + uLightColor * ndotl * atten);
    float alpha = uOpacity;
    if (uGridEnabled > 0.5) {
      // Chart coordinates of this fragment; grid lines sit on integer
      // multiples of the spacing. fwidth keeps the lines ~constant width on
      // screen even where the perspective compresses the sheet near the rim.
      vec2 chart = vec2(-point.x, point.y) * uChartScale;
      vec2 gridCoord = chart / uGridSpacing;
      vec2 lineDist = abs(fract(gridCoord - 0.5) - 0.5) / fwidth(gridCoord);
      float grid = 1.0 - min(min(lineDist.x, lineDist.y) / uGridWidth, 1.0);
      color = mix(color, uGridColor, grid);
      alpha = mix(alpha, uGridOpacity, grid);
    }
    gl_FragColor = vec4(color, alpha);
    #include <fog_fragment>
  }
`

const makeMaterial = () => {
  const colors = canvasColors[canvasTheme]
  return new ShaderMaterial({
    uniforms: UniformsUtils.merge([
      UniformsLib.fog,
      {
        uSurfaceColor: { value: new Color(colors.surface) },
        uGridColor: { value: new Color(colors.grid) },
        uOpacity: { value: 0 },
        uGridEnabled: { value: 0 },
        uGridSpacing: { value: gridSpacing },
        uChartScale: { value: chartScale(curvature) },
        uGridOpacity: { value: GRID_OPACITY },
        uGridWidth: { value: GRID_WIDTH },
        uCurvature: { value: curvature },
        uAmbient: { value: new Color(AMBIENT, AMBIENT, AMBIENT) },
        uLightColor: { value: new Color(LIGHT, LIGHT, LIGHT) },
        uLightDecay: { value: LIGHT_DECAY },
      },
    ]),
    vertexShader,
    fragmentShader,
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    fog: true,
  })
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

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setIndex(index)
  geometry.setDrawRange(0, index.length)
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()

  surface = new Mesh(geometry, makeMaterial())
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
  const positions = surface.geometry.attributes.position.array
  fillSurfacePositions(positions)
  surface.geometry.attributes.position.needsUpdate = true
  surface.geometry.computeBoundingSphere()
  applySurfaceState()
}

// Push the backdrop state into the material. Called on creation and whenever a
// setter runs, so the mesh and its uniforms never drift apart.
const applySurfaceState = () => {
  if (!surface) {
    return
  }
  const u = surface.material.uniforms
  u.uOpacity.value = surfaceShading ? SHADING_OPACITY : 0
  u.uGridEnabled.value = gridEnabled ? 1 : 0
  u.uGridSpacing.value = effectiveSpacing()
  u.uChartScale.value = chartScale(curvature)
  u.uCurvature.value = curvature
  // The mesh only needs to rasterise when at least one aspect is visible.
  surface.visible = surfaceShading || gridEnabled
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
