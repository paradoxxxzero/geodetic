import {
  Box3,
  Color,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Sphere,
  Vector3,
  WebGLRenderer,
  AmbientLight,
  PointLight,
  Fog,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls'

import { createBox, updateBox, updateLayers } from './box'
import { createLink, updateLink } from './link'
import { boxes, links } from './objects'
import './style.css'
import { createSurface, surface } from './surface'
import { xy, chartOf } from './math'
import { createGrid, grid } from './grid'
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

  const ambientLight = new AmbientLight(0xffffff)
  scene.add(ambientLight)

  const pointLight = new PointLight(0xffffff, 1)
  camera.add(pointLight)
  camera.updateProjectionMatrix()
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

export const applyCanvasTheme = () => {
  const colors = canvasColors[canvasTheme]
  scene.background = new Color(colors.background)
  renderer.setClearColor(new Color(colors.background), 1)
  fog.color.setHex(colors.background)
  if (surface) {
    surface.material.color.setHex(colors.surface)
  }
  if (grid) {
    grid.material.color.setHex(colors.grid)
  }
}

export const makeTextTexture = (text, fontSize = 256) => {
  const canvas = document.createElement('canvas')

  const fs = fontSize
  const ff = 'serif'
  const margin = fs / 4

  const ctx = canvas.getContext('2d')
  ctx.font = `${fs}px ${ff}`
  const metrics = ctx.measureText(text)
  const width = metrics.width
  const height = metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent

  canvas.width = width + margin * 2
  canvas.height = height + margin * 2
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  ctx.font = `${fs}px ${ff}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#000000'
  ctx.fillText(text, canvas.width / 2, canvas.height / 2)
  return { canvas, width: canvas.width, height: canvas.height }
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
  createGrid()
  scene.add(grid)
  boxes.forEach(box => {
    createBox(box)
    // The border is a child of the mesh; adding it separately would reparent it.
    scene.add(box.mesh)
  })

  links.forEach(link => {
    createLink(link)
    scene.add(link.line)
  })
  applyCanvasTheme()
  updateLayers()
}

export const clearScene = () => {
  ;[surface, grid].forEach(object => {
    if (object) {
      scene.remove(object)
      disposeObject(object)
    }
  })
  boxes.forEach(box => {
    scene.remove(box.mesh)
    disposeObject(box.mesh)
  })
  links.forEach(link => {
    scene.remove(link.line)
    disposeObject(link.line)
  })
  boxes.length = 0
  links.length = 0
}

export const reset = oldCurvature => {
  const visibility = {
    surface: surface.visible,
    grid: grid.visible,
  }
  const previousBoxes = [...boxes]
  const previousLinks = [...links]
  const converted = previousBoxes.map(box =>
    xy(chartOf(box.center, oldCurvature))
  )

  clearScene()
  previousBoxes.forEach((box, i) => {
    // chartOf/xy are inverses, so switching curvature there and back returns
    // every box to exactly the same place instead of drifting.
    box.center = converted[i]
    boxes.push(box)
  })
  previousLinks.forEach(link => links.push(link))
  set()
  surface.visible = visibility.surface
  grid.visible = visibility.grid
}

// Navigate mode hands the pointer to OrbitControls (orbit/pan/zoom) instead of
// the diagram-editing gestures; wheel zoom replaces the curvature wheel.
export const toggleNavigate = () => {
  controls.enabled = !controls.enabled
  controls.enableZoom = controls.enabled
  renderer.domElement.style.cursor = controls.enabled ? 'grab' : ''
  render()
  return controls.enabled
}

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
