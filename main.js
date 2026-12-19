import { interactions } from './interact'
import { initHandles } from './handles'
import {
  camera,
  initialize3d,
  render,
  renderer,
  set,
  applyCanvasTheme,
  onThemeChange,
  syncLineResolution,
} from './render'
import { rebuildLinkLabels } from './link'
import { initTheme } from './theme'
import { loadSaved } from './history'
import { initUi } from './ui'
import './style.css'

onThemeChange(rebuildLinkLabels)
initialize3d()
set()
initTheme()
applyCanvasTheme()
loadSaved()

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
  camera.updateProjectionMatrix()
  renderer.setSize(width, height)
  syncLineResolution(width, height)
  render()
}

window.addEventListener('resize', size)
window.addEventListener('deviceorientation', size)
size()

interactions()
initUi()
initHandles()
render()
