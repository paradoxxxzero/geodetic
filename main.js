import { initGestures } from './gestures'
import { initHandles } from './handles'
import {
  camera,
  initialize3d,
  render,
  set,
  applyCanvasTheme,
  onThemeChange,
  setMode,
  getMode,
} from './render'
import { resize } from './gl/renderer'
import { rebuildLinkLabels } from './link'
import { rebuildThemedBoxes } from './box'
import { initTheme } from './theme'
import { loadSaved } from './history'
import { toggleForce } from './force'
import { initUi } from './ui'
import { loadAllFonts } from './fonts'
import './style.css'

onThemeChange(() => {
  rebuildLinkLabels()
  rebuildThemedBoxes()
})
// Label textures are rasterised synchronously into canvases, and canvas only
// picks a web font up once it has loaded, so the bundled fonts are fetched
// before the first diagram is built (set()/loadSaved() below).
await loadAllFonts()
initialize3d()
set()
initTheme()
applyCanvasTheme()
// A fresh session with no saved diagram opens on the default molecule, which
// carries no coordinates of its own: settle it with a one-shot force pass.
if (!loadSaved()) {
  toggleForce()
}

let lastWidth = 0
let lastHeight = 0

const size = () => {
  const width = window.innerWidth
  const height = window.innerHeight
  if (width === lastWidth && height === lastHeight) {
    return
  }
  lastWidth = width
  lastHeight = height

  camera.aspect = width / height
  // Fit the whole disk on portrait screens.
  camera.zoom = Math.min(1, width / height)
  camera.updateMatrices()
  resize(width, height, window.devicePixelRatio)
  render()
}

window.addEventListener('resize', size)
window.addEventListener('deviceorientation', size)
size()

// The gesture manager listens on the handles container, so build the handles
// first; it owns every pointer/wheel/key event for canvas, handles and camera.
initHandles()
initUi()
initGestures()
// setMode owns the mode-dependent state (cursor, controls); nothing calls it
// during startup, so re-apply the default mode once to make the canvas
// consistent (cursor and controls match the default mode) from the first frame.
setMode(getMode())
render()
