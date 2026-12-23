import {
  initGL,
  resize as resizeGL,
  setClearColor,
  setFog as setFogGL,
  setPostEffect,
  drawScene,
  scene,
  canvas,
  fog,
} from './gl/renderer'
import { Camera, OrbitControls } from './gl/camera'
import { Raycaster } from './gl/raycast'
import { hexToRgb } from './gl/color'

import { createBox, updateBox, updateLayers, applyCurvatureScale } from './box'
import { createLink, updateLink } from './link'
import { boxes, links } from './objects'
import './style.css'
import {
  createSurface,
  updateSurface,
  surface,
  applySurfaceColors,
} from './surface'
import { xy, chartOf, curvatureSpin } from './math'
import { outlinePoints } from './shapes'
import { disposeObject } from './dispose'
import { canvasColors, canvasTheme, canvasStyle } from './theme'
// Circular (handles.js imports render.js); positionSelectedHandles is only
// reached at call time, once both modules are fully evaluated.
import { positionSelectedHandles } from './handles'

export { scene }

export let camera, raycaster, controls

export const initialize3d = () => {
  const canvasElement = document.createElement('canvas')
  canvasElement.id = 'c3d'
  document.body.appendChild(canvasElement)
  initGL(canvasElement)
  resizeGL(window.innerWidth, window.innerHeight, window.devicePixelRatio)

  camera = new Camera(90, window.innerWidth / window.innerHeight, 0.01, 1000)
  camera.position = [0, 0, -0.99]
  camera.up = [0, 1, 0]
  camera.target = [0, 0, 0]
  camera.zoom = Math.min(1, window.innerWidth / window.innerHeight)
  camera.updateMatrices()

  raycaster = new Raycaster()

  controls = new OrbitControls(camera, canvasElement)
  controls.target = [0, 0, 0]
  controls.minDistance = 0
  controls.maxDistance = 100
  // Draw-only: orbiting changes the camera, not the geometry, and this fires
  // during initialize3d() before set() has built any meshes.
  controls.addEventListener('change', () => drawScene(camera))
  controls.update()
}

// Fog is on by default: toggled with "f". `scene.fog` doubles as the enabled
// marker that the state snapshot reads.
export const setFog = enabled => {
  scene.fog = enabled ? fog : null
  setFogGL(enabled, hexToRgb(canvasColors[canvasTheme].background), 0.1, 40)
}

export const toggleFog = () => {
  setFog(!scene.fog)
  return Boolean(scene.fog)
}

let themeListener = null
export const onThemeChange = listener => {
  themeListener = listener
}

// Push the canvas palette into the clear colour, fog and the backdrop uniforms.
// No label rebuild: that is the theme listener's job, and scene rebuilds
// (set/reset) must not re-rasterise text they just created.
export const applyCanvasColors = () => {
  const colors = canvasColors[canvasTheme]
  setClearColor(hexToRgb(colors.background))
  fog.color = hexToRgb(colors.background)
  // The backdrop draws both the sheet and the grid; both colours live in its
  // material now that the grid is not a separate object.
  applySurfaceColors()
}

// Overall multiplier for the signature effects, driven by the toolbar's FX
// slider; 1 is the per-style default below.
let postStrength = 1

// Map the active canvas style onto a post-process signature. Synthwave gets a
// neon bloom (stronger on the dark variation, where the neon reads), Futuristic
// a holo scanline, Blueprint a framed vignette; the rest draw plain.
const applyPostEffect = () => {
  const dark = canvasTheme === 'dark'
  const s = postStrength
  if (canvasStyle === 'synth') {
    setPostEffect({ bloom: (dark ? 1.2 : 0.6) * s })
  } else if (canvasStyle === 'future') {
    setPostEffect({ scanline: (dark ? 0.4 : 0.26) * s })
  } else if (canvasStyle === 'blueprint') {
    setPostEffect({ vignette: 0.8 * s })
  } else {
    setPostEffect(null)
  }
}

export const getPostStrength = () => postStrength
export const setPostStrength = value => {
  postStrength = Math.max(0, Math.min(2, value))
  applyPostEffect()
  render()
}

export const applyCanvasTheme = () => {
  applyCanvasColors()
  applyPostEffect()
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
  drawScene(camera)
  // Handles ride the frame that was just drawn, so they never lag a moving
  // node (force layout, overlap resolution) by a frame.
  positionSelectedHandles()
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
    scene.add(box.mesh)
    scene.add(box.line)
  })

  links.forEach(link => {
    // createLink() adds the ribbon, label and (lazily) arrowheads to the scene.
    createLink(link)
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
    scene.remove(box.line)
    disposeObject(box.mesh)
    disposeObject(box.line)
  })
  links.forEach(link => {
    scene.remove(link.line)
    disposeObject(link.line)
    // Arrowhead meshes own their baked buffers; release them whole.
    for (const key of ['headMesh', 'tailMesh']) {
      const mesh = link[key]
      if (mesh) {
        scene.remove(mesh)
        mesh.dispose()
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
    // outlinePoints rebuilds the outline axis-aligned, so re-apply the rotation
    // box.spin carries: rect boxes read it from these points, other shapes from
    // box.spin in updateBox (keeping the points in step avoids a stale outline).
    if (box.spin) {
      box.points = box.points.map(p => curvatureSpin(p, box.center, box.spin))
    }
    // Positive curvature compresses the disk, so rescale the outline to keep
    // boxes reading at a consistent apparent size.
    applyCurvatureScale(box)
  })
  // The backdrop samples the quadric, so its mesh follows the curvature too;
  // updateSurface() rewrites the positions in place (no reallocation).
  updateSurface()
}

// Interaction modes. 'view' (the default) keeps the custom canvas gestures and
// reinterprets the left drag; 'nav' hands the pointer to OrbitControls:
//   view  — left drag rotates the whole diagram in its plane
//   edit  — select / move boxes, marquee, link
//   nav   — orbit, pan and zoom the camera
export let mode = 'view'

export const getMode = () => mode

export const setMode = next => {
  mode = next
  controls.enabled = next === 'nav'
  controls.enableZoom = next === 'nav'
  canvas.style.cursor = next === 'nav' ? 'grab' : ''
  render()
  // Let the toolbar/help reflect the new mode without importing the UI here.
  window.dispatchEvent(new Event('geodetic:mode'))
  return mode
}

// Kept for the existing Nav button / `c` key: toggle between nav and edit.
export const toggleNavigate = () => setMode(mode === 'nav' ? 'edit' : 'nav')

export const resetCamera = () => {
  // The camera sits along -z for every curvature. For k>0 the diagram is the
  // upper sheet of k(x²+y²)+z²=1 (chart centre at the north pole, chart rim at
  // the equator), viewed from just inside the sphere so the whole dome is in
  // front of the viewer and boxes face this way (getPoints pre-mirrors them
  // for the inside view); the depth-sorted paint order keeps the far side
  // behind, so no back node ever paints over a near one.
  // The rig is repositioned from scratch, so drop the trackball orientation
  // first: controls.update() then rebuilds position and up from the rest pose.
  controls.resetOrientation()
  camera.position = [0, 0, -0.99]
  camera.zoom = Math.min(1, camera.aspect)
  camera.target = [0, 0, 0]
  controls.target = [0, 0, 0]
  controls.update()
  render()
}
