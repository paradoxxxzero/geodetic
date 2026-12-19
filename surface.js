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
    // The sheet is the quadric k(x²+y²)+z²=1, so its normal is the gradient
    // (kx, ky, z) — analytic, independent of triangle winding, and valid for
    // every curvature. Flip it toward the viewer so the headlight below sees
    // the side the camera is on.
    vec3 normal = normalize(vec3(
      uCurvature * vWorldPosition.x,
      uCurvature * vWorldPosition.y,
      vWorldPosition.z
    ));
    // Headlight at the camera: brightness follows how directly each patch
    // faces the viewer, so the curved sheet reads as a curved sheet.
    vec3 toCamera = cameraPosition - vWorldPosition;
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
      vec2 chart = vec2(-vWorldPosition.x, vWorldPosition.y) * uChartScale;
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
export const createSurface = () => {
  const res = 100
  const extent = chartExtent(curvature)
  const positions = new Float32Array(3 * res * res)
  const index = []

  for (let i = 0; i < res; i++) {
    for (let j = 0; j < res; j++) {
      const u = ((i / (res - 1)) * 2 - 1) * extent
      const v = ((j / (res - 1)) * 2 - 1) * extent
      const [x, y, z] = xy([u, v])
      const at = 3 * (i * res + j)
      positions[at] = x
      positions[at + 1] = y
      positions[at + 2] = z
      if (i > 0 && j < res - 1) {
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
