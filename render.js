import {
  Box3,
  Color,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Sphere,
  Vector3,
  WebGLRenderer,
  Fog,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls'

import { createBox, updateBox, updateLayers } from './box'
import { createLink, updateLink } from './link'
import { boxes, links } from './objects'
import './style.css'
import { createSurface, updateSurface, surface } from './surface'
import { xy, chartOf } from './math'
import { outlinePoints } from './shapes'
import { disposeObject } from './dispose'
import { canvasColors, canvasTheme } from './theme'

export let renderer, camera, scene, raycaster, controls

export const initialize3d = () => {
  renderer = new WebGLRenderer({
    antialias: true,
  })

  renderer.setPixelRatio(window.devicePixelRatio)
  renderer.setSize(window.innerWidth, window.innerHeight)

  renderer.domElement.id = 'c3d'
  document.body.appendChild(renderer.domElement)

  camera = new PerspectiveCamera(
    90,
    window.innerWidth / window.innerHeight,
    0.01,
    1000
  )
  camera.position.set(0, 0, -0.99)
  camera.up.set(0, 1, 0)
  camera.lookAt(0, 0, 10)
  camera.zoom = Math.min(1, window.innerWidth / window.innerHeight)
  camera.updateProjectionMatrix()

  raycaster = new Raycaster()
  raycaster.params.Line.threshold = 0.02

  scene = new Scene()
  // Fog is opt-in: toggled with "f". Leaving it null is the crisp default.
  scene.fog = null

  // The backdrop shades itself with a headlight at the camera (see
  // surface.js), so the scene needs no light rig of its own.
  scene.add(camera)

  controls = new OrbitControls(camera, renderer.domElement)
  controls.target.set(0, 0, 0)
  controls.minDistance = 0
  controls.maxDistance = 100
  controls.addEventListener('change', () => renderer.render(scene, camera))
  controls.update()
}

const fog = new Fog(0xffffff, 0.1, 40)

export const setFog = enabled => {
  scene.fog = enabled ? fog : null
}

export const toggleFog = () => {
  setFog(!scene.fog)
  return Boolean(scene.fog)
}

let themeListener = null
export const onThemeChange = listener => {
  themeListener = listener
}

// Push the canvas palette into the scene background, clear colour, fog and the
// backdrop uniforms. No label rebuild: that is the theme listener's job, and
// scene rebuilds (set/reset) must not re-rasterise text they just created.
export const applyCanvasColors = () => {
  const colors = canvasColors[canvasTheme]
  scene.background = new Color(colors.background)
  renderer.setClearColor(new Color(colors.background), 1)
  fog.color.setHex(colors.background)
  if (surface) {
    // The backdrop draws both the sheet and the grid; both colours live in
    // its shader uniforms now that the grid is not a separate object.
    surface.material.uniforms.uSurfaceColor.value.setHex(colors.surface)
    surface.material.uniforms.uGridColor.value.setHex(colors.grid)
  }
}

export const applyCanvasTheme = () => {
  applyCanvasColors()
  themeListener?.()
}

// Text textures are supersampled so they stay crisp when the camera zooms in;
// callers divide the canvas pixel size by the returned `scale` to keep world
// sizes unchanged. The scale is capped so long labels stay under the canvas
// size limit (above it the rasteriser silently produces an empty canvas).
export const TEXT_SCALE = 3
// Long labels keep the full supersample up to this raster width; beyond it the
// scale drops (the empty-canvas probe below still guards the hard limit).
export const TEXT_LIMIT = 6000

export const makeTextTexture = (
  text,
  fontSize = 256,
  background = '#ffffff',
  color = '#000000',
  fontFamily = ''
) => {
  const canvas = document.createElement('canvas')
  // Sans-serif stack: the serif default read as dated on the curved faces and
  // its thin strokes blurred at small sizes. A selected family (the box font)
  // is tried first, with the system stack kept as the fallback.
  const fallback =
    "-apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
  const ff = fontFamily ? `'${fontFamily}', ${fallback}` : fallback
  // One-shot rasterisation; the CPU path also avoids GPU canvas size limits.
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.font = `${fontSize}px ${ff}`
  const metrics = ctx.measureText(text)
  const baseWidth = metrics.width
  const baseHeight =
    metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent

  let scale = Math.max(
    1,
    Math.min(TEXT_SCALE, Math.floor(TEXT_LIMIT / (baseWidth + fontSize / 2)))
  )

  const draw = () => {
    const fs = fontSize * scale
    const margin = fs / 4
    canvas.width = Math.max(2, Math.round(baseWidth * scale + margin * 2))
    canvas.height = Math.max(2, Math.round(baseHeight * scale + margin * 2))
    if (background) {
      ctx.fillStyle = background
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    ctx.font = `${fs}px ${ff}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = color
    // A hairline stroke thickens the glyphs: minified on the curved faces,
    // thin strokes turn to mush while slightly heavier ones stay crisp.
    ctx.strokeStyle = color
    ctx.lineWidth = fs / 28
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.strokeText(text, canvas.width / 2, canvas.height / 2)
    ctx.fillText(text, canvas.width / 2, canvas.height / 2)
    // Some canvas implementations silently drop draws above a size limit;
    // probe the middle row and fall back to a smaller supersample if empty.
    const row = ctx.getImageData(
      0,
      Math.floor(canvas.height / 2),
      canvas.width,
      1
    ).data
    for (let i = 3; i < row.length; i += 4) {
      if (row[i] > 0) {
        return true
      }
    }
    return false
  }

  let painted = draw()
  while (!painted && scale > 1) {
    scale -= 1
    painted = draw()
  }
  return { canvas, width: canvas.width, height: canvas.height, scale }
}

let selectionListener = null
export const onSelectionChange = listener => {
  selectionListener = listener
}

export const render = () => {
  update()
  renderer.render(scene, camera)
  selectionListener?.()
}

export const update = () => {
  updateLayers()
  boxes.forEach(updateBox)
  links.forEach(updateLink)
}

export const set = () => {
  createSurface()
  scene.add(surface)
  boxes.forEach(box => {
    createBox(box)
    // The border is a child of the mesh; adding it separately would reparent it.
    scene.add(box.mesh)
  })

  links.forEach(link => {
    createLink(link)
    scene.add(link.line)
  })
  // Colours only: createLink() just rasterised the labels with the current
  // theme, so rebuilding them here would double the text work.
  applyCanvasColors()
  updateLayers()
}

export const clearScene = () => {
  if (surface) {
    scene.remove(surface)
    disposeObject(surface)
  }
  boxes.forEach(box => {
    scene.remove(box.mesh)
    disposeObject(box.mesh)
  })
  links.forEach(link => {
    scene.remove(link.line)
    disposeObject(link.line)
    // Arrowhead geometries are shared from the arrow.js cache; release only
    // the per-mesh material.
    for (const key of ['headMesh', 'tailMesh']) {
      const mesh = link[key]
      if (mesh) {
        scene.remove(mesh)
        mesh.material.dispose()
        link[key] = null
      }
    }
    if (link.labelMesh) {
      scene.remove(link.labelMesh)
      disposeObject(link.labelMesh)
      link.labelMesh = null
    }
  })
  boxes.length = 0
  links.length = 0
}

// Re-embed the diagram at the new curvature WITHOUT rebuilding it. Curvature
// only moves points on the quadric — it never changes a box's text, size,
// shape or topology — so tearing the scene down (and re-rasterising every text
// texture) per wheel/pinch step was pure waste. Instead we keep every mesh,
// material and texture, rewrite the source positions, and let the caller's
// render() refill the geometry in one pass.
//
// chartOf/xy are inverses, so converting each centre through the old curvature
// and back returns every box to exactly the same chart place instead of
// drifting. The geometry refill (updateBox/updateLink) is deliberately left to
// the render() that follows, so the buffers are written exactly once.
export const reset = oldCurvature => {
  boxes.forEach(box => {
    box.center = xy(chartOf(box.center, oldCurvature))
    box.points = outlinePoints(box.shape, box.center, box.width, box.height)
  })
  // The backdrop samples the quadric, so its mesh follows the curvature too;
  // updateSurface() rewrites the positions in place (no reallocation).
  updateSurface()
}

// Interaction modes. Only 'nav' hands the pointer to OrbitControls; the other
// three keep the custom canvas gestures but reinterpret the left drag:
//   edit  — select / move boxes, marquee, link (the default)
//   view  — left drag rotates the whole diagram in its plane
//   plane — left drag glides the view over the curved surface
export let mode = 'edit'

export const getMode = () => mode

export const setMode = next => {
  mode = next
  controls.enabled = next === 'nav'
  controls.enableZoom = next === 'nav'
  renderer.domElement.style.cursor = next === 'nav' ? 'grab' : ''
  render()
  // Let the toolbar/help reflect the new mode without importing the UI here.
  window.dispatchEvent(new Event('geodetic:mode'))
  return mode
}

// Kept for the existing Nav button / `c` key: toggle between nav and edit.
export const toggleNavigate = () => setMode(mode === 'nav' ? 'edit' : 'nav')

export const resetCamera = () => {
  camera.position.set(0, 0, -0.99)
  camera.up.set(0, 1, 0)
  camera.lookAt(0, 0, 10)
  camera.zoom = Math.min(1, camera.aspect)
  camera.updateProjectionMatrix()
  controls.target.set(0, 0, 0)
  controls.update()
  render()
}

// Frame every box by pulling the camera back along the view axis until the
// diagram's bounding sphere fits the vertical field of view.
export const fitView = () => {
  const points = []
  boxes.forEach(box => {
    points.push(box.center, ...box.points)
  })
  if (!points.length) {
    resetCamera()
    return
  }
  const bounds = new Box3()
  points.forEach(point => bounds.expandByPoint(new Vector3(...point)))
  const center = bounds.getCenter(new Vector3())
  const radius = bounds.getBoundingSphere(new Sphere()).radius
  const halfFov = (camera.fov * Math.PI) / 360
  const distance = (radius / Math.tan(halfFov)) * 1.15 + 0.5
  camera.position.set(center.x, center.y, center.z - distance)
  camera.up.set(0, 1, 0)
  camera.lookAt(center)
  camera.zoom = 1
  camera.updateProjectionMatrix()
  controls.target.copy(center)
  controls.update()
  render()
}
