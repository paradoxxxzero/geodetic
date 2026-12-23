// Commands shared by the toolbar, the keyboard and the pointer interactions.
import { boxes, links, resetToDefaults } from './objects'
import {
  addBox,
  removeBox,
  changeBoxText,
  rebuildBox,
  updateBox,
  applyCurvatureScale,
} from './box'
import { addLink, removeLink, ensureLinkLabel } from './link'
import { resolveOverlaps } from './collision'
import { wake, setForceStrength, toggleForce } from './force'
import {
  curvature,
  setCurvature,
  surfacePoint,
  raySurface,
  xy,
  chartOf,
  chartExtent,
  curvatureSpin,
  scaleOutline,
} from './math'
import { canvas } from './gl/renderer'
import { v3add, v3sub, v3scale, v3dot, v3normalize, v3length } from './gl/math'
import {
  render,
  reset,
  set,
  clearScene,
  toggleFog,
  camera,
  raycaster,
  resetCamera,
  setFog,
  setPostStrength,
  applyCanvasTheme,
  setMode,
} from './render'
import {
  getGridEnabled,
  getSurfaceShading,
  setGridEnabled,
  setSurfaceShading,
  setGridSpacing,
} from './surface'
import { getLineWidth, setLineWidth, LINE_WIDTH_DEFAULT } from './lines'
import { askText } from './dialog'
import { resetTheme } from './theme'
import { record, undo, redo, saveNow } from './history'
import { finitePoint, restore, snapshot } from './state'
import { fromDot } from './dot'
import { arrowStyle } from './arrow'
import { boxShape, outlinePoints } from './shapes'

const selectedBoxes = () => boxes.filter(box => box.selected)
const selectedLinks = () => links.filter(link => link.selected)

const hexRgb = hex =>
  [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)

export const rgbHex = (color = 0) => {
  const rgb = Array.isArray(color)
    ? color
    : [(color >> 16) & 255, (color >> 8) & 255, color & 255].map(
        value => value / 255
      )
  return (
    '#' +
    rgb
      .map(value => Math.round(Math.min(1, Math.max(0, value)) * 255))
      .map(value => value.toString(16).padStart(2, '0'))
      .join('')
  )
}

const download = (name, url, revoke = false) => {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  if (revoke) {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

export const addBoxAt = async point => {
  const text = await askText('Text for new box?')
  if (!text) {
    return
  }
  record()
  addBox({
    text,
    center: surfacePoint(point),
    fontSize: 256,
  })
  resolveOverlaps()
  render()
}

export const addBoxCentered = async () => {
  const text = await askText('Text for new box?')
  if (!text) {
    return
  }
  record()
  addBox({
    text,
    center: [0, 0, 1],
    fontSize: 256,
  })
  resolveOverlaps()
  render()
}

export const editBox = async box => {
  const text = await askText(`Text for "${box.text}" box?`, box.text)
  if (!text || text === box.text) {
    return
  }
  record()
  changeBoxText(box, text)
  render()
}

export const deleteSelected = () => {
  const chosenBoxes = selectedBoxes()
  const chosenLinks = selectedLinks()
  if (!chosenBoxes.length && !chosenLinks.length) {
    return
  }
  record()
  ;[...chosenLinks].forEach(removeLink)
  ;[...chosenBoxes].forEach(box => {
    ;[...links].filter(link => link.boxes.includes(box)).forEach(removeLink)
    removeBox(box)
  })
  render()
}

export const linkSelected = () => {
  const selected = selectedBoxes()
  if (selected.length < 2) {
    return
  }
  record()
  selected.forEach((a, i) => {
    selected.slice(i + 1).forEach(b => {
      addLink({ boxes: [a, b], color: null })
    })
  })
  render()
}

export const unlinkSelected = () => {
  const selected = selectedBoxes()
  if (selected.length < 2) {
    return
  }
  record()
  ;[...links]
    .filter(link => link.boxes.every(box => selected.includes(box)))
    .forEach(removeLink)
  render()
}

export const resetOrientation = () => {
  const selected = selectedBoxes()
  if (!selected.length) {
    return
  }
  record()
  selected.forEach(box => {
    // outlinePoints rebuilds the shape's own outline axis-aligned (getPoints
    // would hand every shape rect corners); spin = 0 clears the rotation.
    box.points = outlinePoints(box.shape, box.center, box.width, box.height)
    box.spin = 0
  })
  render()
}

// Move every box so the diagram's centroid sits at the chart origin: the
// chart-space mean of the centres is subtracted from each box and the result
// re-projected onto the surface. Outlines are rebuilt around the new centres
// with the spin and curvature scale re-applied, mirroring reset().
export const centerDiagram = () => {
  if (!boxes.length) {
    return
  }
  record()
  const mean = [0, 0]
  boxes.forEach(box => {
    const chart = chartOf(box.center)
    mean[0] += chart[0]
    mean[1] += chart[1]
  })
  mean[0] /= boxes.length
  mean[1] /= boxes.length
  boxes.forEach(box => {
    const chart = chartOf(box.center)
    box.center = xy([chart[0] - mean[0], chart[1] - mean[1]])
    box.points = outlinePoints(box.shape, box.center, box.width, box.height)
    if (box.spin) {
      box.points = box.points.map(p => curvatureSpin(p, box.center, box.spin))
    }
    applyCurvatureScale(box)
  })
  render()
}

const clampCurvature = value => Math.max(-5, Math.min(5, value))

// `shouldRecord` is false for continuous gestures (wheel/pinch) that coalesce
// many deltas into one undo step; the gesture records once at its start.
export const setCurvatureValue = (value, shouldRecord = true) => {
  const next = clampCurvature(value)
  if (Math.abs(next - curvature) < 1e-6) {
    return
  }
  if (shouldRecord) {
    record()
  }
  const oldCurvature = curvature
  setCurvature(next)
  reset(oldCurvature)
  render()
  // A parked persistent force should re-settle at the new curvature.
  wake()
}

export const changeCurvature = (delta, shouldRecord = true) =>
  setCurvatureValue(curvature + delta, shouldRecord)

export const cycleCurvature = () => {
  setCurvatureValue(curvature === -1 ? 0 : curvature === 0 ? 1 : -1)
}

export const toggleGrid = () => {
  setGridEnabled(!getGridEnabled())
  render()
}

export const toggleSurface = () => {
  setSurfaceShading(!getSurfaceShading())
  render()
}

// The Grid and Surface controls are one button cycling surface -> grid ->
// both -> none; the g / s keys still toggle each independently.
const SURFACE_GRID_MODES = [
  { surface: true, grid: false, label: 'Surface' },
  { surface: false, grid: true, label: 'Grid' },
  { surface: true, grid: true, label: 'Both' },
  { surface: false, grid: false, label: 'None' },
]

const currentSurfaceGrid = () => {
  const surface = getSurfaceShading()
  const grid = getGridEnabled()
  return (
    SURFACE_GRID_MODES.find(
      mode => mode.surface === surface && mode.grid === grid
    ) ?? SURFACE_GRID_MODES[0]
  )
}

export const surfaceGridLabel = () => currentSurfaceGrid().label

export const cycleSurfaceGrid = () => {
  const index = SURFACE_GRID_MODES.indexOf(currentSurfaceGrid())
  const next = SURFACE_GRID_MODES[(index + 1) % SURFACE_GRID_MODES.length]
  setSurfaceShading(next.surface)
  setGridEnabled(next.grid)
  render()
}

// Dragging the spacing slider pins the spacing; passing auto = true (clicking
// the readout) hands it back to the curvature-following default.
export const changeGridSpacing = (value, auto = false) => {
  setGridSpacing(value, auto)
  render()
}

// Stroke width is world units; every ribbon reads it on the next update.
export const changeLineWidth = value => {
  setLineWidth(value)
  render()
}

export const toggleFogView = () => {
  toggleFog()
  render()
}

export const setBoxColor = hex => {
  const selected = selectedBoxes()
  if (!selected.length) {
    return
  }
  record()
  const color = hexRgb(hex)
  selected.forEach(box => {
    box.color = color
    // The face colour is baked into the label texture, so a change re-builds
    // the box instead of tinting the (now white) material.
    rebuildBox(box)
  })
  render()
}

// Drop every custom style on the selection back to the theme defaults: no
// explicit face/label colour, no explicit font, default size and shape. This is
// the "remove the defined colour / custom style" affordance.
export const resetBoxStyle = () => {
  const selected = selectedBoxes()
  if (!selected.length) {
    return
  }
  record()
  selected.forEach(box => {
    box.color = null
    box.textColor = null
    box.font = undefined
    box.fontSize = 256
    box.shape = boxShape('box')
    rebuildBox(box)
  })
  render()
}

export const setBoxFontSize = size => {
  const selected = selectedBoxes()
  if (!selected.length) {
    return
  }
  record()
  selected.forEach(box => {
    box.fontSize = Number(size)
    rebuildBox(box)
  })
  render()
}

export const setBoxShape = shape => {
  const selected = selectedBoxes()
  if (!selected.length) {
    return
  }
  record()
  selected.forEach(box => {
    box.shape = boxShape(shape)
    rebuildBox(box)
  })
  render()
}

export const setBoxFont = font => {
  const selected = selectedBoxes()
  if (!selected.length) {
    return
  }
  record()
  selected.forEach(box => {
    box.font = font
    // The font is baked into the label texture, so re-rasterise the box.
    rebuildBox(box)
  })
  render()
}

export const setLinkColor = hex => {
  const chosen = selectedLinks().length ? selectedLinks() : links
  if (!chosen.length) {
    return
  }
  record()
  const color = hexRgb(hex)
  chosen.forEach(link => {
    link.color = color
  })
  render()
}

export const setLinkLabel = text => {
  const chosen = selectedLinks()
  if (!chosen.length) {
    return
  }
  record()
  chosen.forEach(link => {
    link.label = text
    ensureLinkLabel(link)
  })
  render()
}

// `end` is 'head' (towards boxes[1]) or 'tail' (towards boxes[0]); style is an
// arrow.js arrowhead name.
export const setLinkArrowEnd = (end, style) => {
  const chosen = selectedLinks()
  if (!chosen.length) {
    return
  }
  record()
  chosen.forEach(link => {
    link[end] = arrowStyle(style)
  })
  render()
}

export const connectBoxes = (a, b) => {
  if (!a || !b || a === b) {
    return
  }
  if (links.some(link => link.boxes.includes(a) && link.boxes.includes(b))) {
    return
  }
  record()
  addLink({ boxes: [a, b], color: null })
  render()
}

// Align/distribute work in screen space: the perspective projection of the
// surface makes chart-space alignment look wrong on screen, so we project each
// centre, align the projected coordinates, then unproject back onto the
// surface. Orientation is reset to axis-aligned; these are layout tidying
// actions.
const screenOf = box => {
  const v = camera.project(box.center)
  return [
    ((v[0] + 1) / 2) * window.innerWidth,
    ((1 - v[1]) / 2) * window.innerHeight,
  ]
}

// Screen point -> exact surface point. The ray is solved against the quadric
// analytically (raySurface); raycasting the backdrop mesh would land on its
// triangle planes, which sit off the surface.
export const surfaceAtRay = ray => raySurface(ray.origin, ray.direction)

// Chart radius of a surface point: the backdrop is sampled over a square of
// half-width chartExtent, so this is where the drawn sheet stops.
const chartRadiusOf = point => {
  const ch = chartOf(point)
  return Math.hypot(ch[0], ch[1])
}

// Rotate a ray toward the camera's view axis (camera -> target) until its
// unprojected chart radius fits within the drawn surface, returning the hit at
// the smallest such rotation. The ray direction and the axis are unit vectors,
// so the rotation is a slerp in the plane they span. Near the edge of a
// strongly curved surface the raw ray either misses the visible sheet
// (negative curvature, where the silhouette sits at infinity) or lands far
// beyond the backdrop; the old step-toward-centre fallback was erratic there
// and threw dragged boxes off the diagram. Clamping keeps the unprojection
// continuous and the box on the drawn sheet.
const clampRayToSurface = ray => {
  const axis = v3normalize(v3sub(camera.target, camera.position))
  const d0 = ray.direction
  const cosTheta = v3dot(d0, axis)
  const thetaMax = Math.acos(Math.min(1, Math.max(-1, cosTheta)))
  // Unit vector perpendicular to d0, in the plane spanned by d0 and the axis.
  const w = v3normalize(v3sub(axis, v3scale(d0, cosTheta)))
  if (v3length(w) < 1e-9) {
    return surfaceAtRay({ origin: ray.origin, direction: axis })
  }
  const maxR = chartExtent(curvature)
  const fits = d => {
    const point = surfaceAtRay({ origin: ray.origin, direction: d })
    return point !== null && chartRadiusOf(point) <= maxR
  }
  // Binary search the smallest rotation of d0 toward the axis that fits.
  let lo = 0
  let hi = thetaMax
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    const d = v3add(v3scale(d0, Math.cos(mid)), v3scale(w, Math.sin(mid)))
    if (fits(d)) {
      hi = mid
    } else {
      lo = mid
    }
  }
  const d = v3add(v3scale(d0, Math.cos(hi)), v3scale(w, Math.sin(hi)))
  return surfaceAtRay({ origin: ray.origin, direction: d })
}

export const surfaceAtScreen = (x, y) => {
  const p = [(2 * x) / window.innerWidth - 1, 1 - (2 * y) / window.innerHeight]
  raycaster.setFromCamera(p, camera)
  const point = surfaceAtRay(raycaster.ray)
  const maxR = chartExtent(curvature)
  if (point !== null && chartRadiusOf(point) <= maxR) {
    return point
  }
  // The ray missed the visible sheet or landed beyond the drawn surface: clamp
  // it toward the view axis so the box stays on the diagram, continuously.
  return clampRayToSurface(raycaster.ray)
}

const placeBoxAtScreen = (box, x, y) => {
  const point = surfaceAtScreen(x, y)
  if (!point) {
    return
  }
  box.center = point
  // Layout tidying resets orientation (see alignSelected): rebuild the shape's
  // own outline axis-aligned and clear the rotation every shape carries.
  box.spin = 0
  box.points = outlinePoints(box.shape, box.center, box.width, box.height)
  updateBox(box)
}

// Screen-space bounding box of a box (minX, minY, maxX, maxY).
const screenRect = box => {
  const rect = [Infinity, Infinity, -Infinity, -Infinity]
  box.points.forEach(p => {
    const v = camera.project(p)
    const x = ((v[0] + 1) / 2) * window.innerWidth
    const y = ((1 - v[1]) / 2) * window.innerHeight
    rect[0] = Math.min(rect[0], x)
    rect[1] = Math.min(rect[1], y)
    rect[2] = Math.max(rect[2], x)
    rect[3] = Math.max(rect[3], y)
  })
  return rect
}

// 1D separation along the free axis: keep a visible gap between boxes that
// would otherwise sit on top of each other after an align. Positions are the
// true projected centres and the gaps use each box's asymmetric extent from
// its centre to the screen-rect edge (curved patches are not symmetric).
// Overlaps are resolved symmetrically (both boxes of a pair move) so the
// cluster keeps its centre and no box is pushed off the surface.
const separate = (pos, left, right, pad = 8) => {
  const order = pos.map((v, i) => i).sort((a, b) => pos[a] - pos[b])
  const out = [...pos]
  for (let iter = 0; iter < 10; iter++) {
    let moved = false
    for (let k = 1; k < order.length; k++) {
      const i = order[k - 1]
      const j = order[k]
      const deficit = out[i] + right[i] + left[j] + pad - out[j]
      if (deficit > 0) {
        out[i] -= deficit / 2
        out[j] += deficit / 2
        moved = true
      }
    }
    if (!moved) {
      break
    }
  }
  return out
}

export const alignSelected = mode => {
  const selected = selectedBoxes()
  if (selected.length < 2) {
    return
  }
  record()
  const horizontal = ['left', 'right', 'hcenter'].includes(mode)
  const rects = selected.map(screenRect)
  const mean = values => values.reduce((a, b) => a + b, 0) / values.length
  // Align against the box edges (not the centres) so the result looks like
  // the standard align buttons; the offset moves each centre to its edge.
  const edgeOf = r =>
    horizontal
      ? mode === 'right'
        ? r[2]
        : mode === 'hcenter'
          ? (r[0] + r[2]) / 2
          : r[0]
      : mode === 'bottom'
        ? r[3]
        : mode === 'vmiddle'
          ? (r[1] + r[3]) / 2
          : r[1]
  const edges = rects.map(edgeOf)
  const target =
    mode === 'right' || mode === 'bottom'
      ? Math.max(...edges)
      : mode === 'hcenter' || mode === 'vmiddle'
        ? mean(edges)
        : Math.min(...edges)
  const offsetOf = r =>
    horizontal
      ? mode === 'right'
        ? -(r[2] - r[0]) / 2
        : mode === 'hcenter'
          ? 0
          : (r[2] - r[0]) / 2
      : mode === 'bottom'
        ? -(r[3] - r[1]) / 2
        : mode === 'vmiddle'
          ? 0
          : (r[3] - r[1]) / 2
  const freeIdx = horizontal ? 1 : 0
  const measure = () => {
    const rs = selected.map(screenRect)
    const pos = selected.map(screenOf).map(p => p[freeIdx])
    return {
      rs,
      pos,
      left: rs.map((r, i) => pos[i] - r[freeIdx]),
      right: rs.map((r, i) => r[freeIdx + 2] - pos[i]),
    }
  }
  const place = (freeVals, offsVals) =>
    selected.forEach((box, i) =>
      placeBoxAtScreen(
        box,
        horizontal ? target + offsVals[i] : freeVals[i],
        horizontal ? freeVals[i] : target + offsVals[i]
      )
    )
  // Aligning collapses the aligned axis; boxes whose free-axis positions are
  // close would end up on top of each other, so spread them apart. The
  // projected box size changes with its position on the curved surface, so
  // iterate: place, re-measure, correct the edge offsets and re-spread the
  // free axis until the layout settles.
  let m = measure()
  let offs = m.rs.map(offsetOf)
  let free = separate(m.pos, m.left, m.right)
  for (let pass = 0; pass < 5; pass++) {
    place(free, offs)
    m = measure()
    offs = offs.map((o, i) => o - (edgeOf(m.rs[i]) - target))
    free = separate(m.pos, m.left, m.right)
  }
  place(free, offs)
  render()
}

export const distributeSelected = mode => {
  const selected = selectedBoxes()
  if (selected.length < 3) {
    return
  }
  record()
  const horizontal = mode === 'h'
  const pts = selected.map(screenOf)
  const order = selected
    .map((box, i) => i)
    .sort((a, b) =>
      horizontal ? pts[a][0] - pts[b][0] : pts[a][1] - pts[b][1]
    )
  const axisOf = p => (horizontal ? p[0] : p[1])
  const first = axisOf(pts[order[0]])
  const last = axisOf(pts[order[order.length - 1]])
  const step = (last - first) / (order.length - 1)
  order.forEach((index, i) => {
    const target = first + step * i
    const [x, y] = pts[index]
    placeBoxAtScreen(
      selected[index],
      horizontal ? target : x,
      horizontal ? y : target
    )
  })
  render()
}

export const scaleSelected = factor => {
  const selected = selectedBoxes()
  if (!selected.length) {
    return
  }
  record()
  selected.forEach(box => {
    box.fontSize = Math.max(
      32,
      Math.min(1024, Math.round((box.fontSize ?? 256) * factor))
    )
    rebuildBox(box)
  })
  render()
}

// Live preview of a global scale — the drag-time half of the Scale slider.
// Updates each box's font size and rescales its geometry in place, but skips
// the label re-rasterisation that makes rebuildBox() expensive (~9ms/box). The
// texture stays stretched until commitBoxScale() re-rasterises it, so a drag
// stays smooth instead of re-rasterising every label on every input event.
export const previewScaleAllBoxes = factor => {
  if (!boxes.length) {
    return
  }
  // Stroke width is one global world-space value shared by every box border
  // and link, so scale it with the diagram too — borders stay proportional
  // to the boxes they draw instead of reading thinner as the diagram grows.
  setLineWidth(getLineWidth() * factor)
  boxes.forEach(box => {
    const oldFontSize = box.fontSize ?? 256
    const fontSize = Math.max(
      32,
      Math.min(1024, Math.round(oldFontSize * factor))
    )
    box.fontSize = fontSize
    // Point markers are a fixed world size (POINT_SIZE), not font-driven, so
    // they don't scale — same as scaleSelected() / rebuildBox().
    if (box.shape === 'point') {
      return
    }
    // Rescale the outline and world dimensions by the font-size ratio (not the
    // raw factor) so the geometry always agrees with the font size that the
    // snapshot and undo will restore. render() rewrites the meshes.
    const scale = fontSize / oldFontSize
    if (scale === 1) {
      return
    }
    box.width *= scale
    box.height *= scale
    box.points = scaleOutline(box.points, box.center, scale)
  })
  render()
}

// Re-rasterise every box's label at its current font size — the crisp commit
// that follows a previewScaleAllBoxes() drag. The geometry is already in place,
// so this only rebuilds the stretched textures.
export const commitBoxScale = () => {
  if (!boxes.length) {
    return
  }
  boxes.forEach(box => rebuildBox(box))
  render()
}

const cloneBox = (box, du, dv) => {
  const [u, v] = chartOf(box.center)
  const copy = {
    text: box.text,
    center: xy([u + du, v + dv]),
    color: box.color ? [...box.color] : null,
    fontSize: box.fontSize ?? 256,
    textColor: box.textColor ? [...box.textColor] : undefined,
    font: box.font,
  }
  addBox(copy)
  return copy
}

export const duplicateSelected = () => {
  const selected = selectedBoxes()
  if (!selected.length) {
    return
  }
  record()
  const copies = selected.map(box => cloneBox(box, 0.3, 0.3))
  const linked = links.filter(link =>
    link.boxes.every(box => selected.includes(box))
  )
  selected.forEach(box => {
    box.selected = false
  })
  copies.forEach(box => {
    box.selected = true
  })
  linked.forEach(link => {
    addLink({
      boxes: [
        copies[selected.indexOf(link.boxes[0])],
        copies[selected.indexOf(link.boxes[1])],
      ],
      color: link.color,
    })
  })
  resolveOverlaps()
  render()
}

let clipboard = null

export const copySelected = () => {
  const selected = selectedBoxes()
  if (!selected.length) {
    return
  }
  clipboard = selected.map(box => ({
    text: box.text,
    chart: chartOf(box.center),
    color: box.color ? [...box.color] : null,
    fontSize: box.fontSize ?? 256,
    textColor: box.textColor ? [...box.textColor] : undefined,
    font: box.font,
  }))
}

export const pasteClipboard = () => {
  if (!clipboard?.length) {
    return
  }
  record()
  const copies = clipboard.map(item =>
    cloneBox({ ...item, center: xy(item.chart) }, 0.3, 0.3)
  )
  boxes.forEach(box => {
    box.selected = false
  })
  copies.forEach(box => {
    box.selected = true
  })
  resolveOverlaps()
  render()
}

export const undoAction = () => {
  if (undo()) {
    render()
  }
}

export const redoAction = () => {
  if (redo()) {
    render()
  }
}

export const newDiagram = () => {
  record()
  clearScene()
  resetToDefaults()
  set()
  render()
  window.dispatchEvent(new Event('geodetic:diagram-replaced'))
  // The default molecule carries no coordinates of its own, so settle it with
  // a one-shot force pass — the same auto-layout a coordinate-less load gets.
  toggleForce()
}

// Reset every setting to its default — camera, curvature, grid, surface, grid
// spacing, stroke width, fog, effect and force strength, interaction mode and
// the UI/canvas theme — while leaving the diagram alone: box positions, sizes
// and content stay exactly as the user placed them. Curvature re-embeds the
// boxes at the same chart coordinates (reset()) and the theme re-skins them in
// place (rebuildThemedBoxes()), so neither moves or reshapes the layout beyond
// what an ordinary curvature/theme change does.
export const resetSettings = () => {
  record()
  resetCamera()
  setCurvatureValue(-1, false)
  setGridEnabled(true)
  setSurfaceShading(true)
  setGridSpacing(1, true)
  setLineWidth(LINE_WIDTH_DEFAULT)
  setFog(true)
  setPostStrength(1)
  setForceStrength(1)
  setMode('view')
  resetTheme()
  applyCanvasTheme()
  render()
}

export const saveDiagram = () => {
  saveNow()
  const blob = new Blob([JSON.stringify(snapshot(), null, 2)], {
    type: 'application/json',
  })
  download('geodetic-diagram.json', URL.createObjectURL(blob), true)
}

export const downloadDotText = text => {
  const blob = new Blob([text], { type: 'text/vnd.graphviz' })
  download('geodetic-diagram.dot', URL.createObjectURL(blob), true)
}

// Replace the graph from DOT text (the editor's Apply). As with a file load,
// the live curvature/grid settings are kept and only the graph is replaced.
// Returns null on success, or the parse error message so the editor can show
// it and keep the user's text.
export const applyDotText = text => {
  try {
    const dot = fromDot(text)
    const data = { ...snapshot(), ...dot }
    record()
    restore(data)
    saveNow()
    render()
    // No node carried a pos: the graph is on the grid fallback, so run a
    // one-shot force pass to settle it into a real layout.
    if (dot.unpositioned) {
      toggleForce()
    }
    return null
  } catch (e) {
    return e instanceof Error ? e.message : 'Could not parse that DOT'
  }
}

// A DOT file announces itself with a strict/digraph/graph header (possibly
// behind comments); anything else is treated as the JSON format.
const looksLikeDot = text =>
  /^(strict\s+)?(digraph|graph)\b/.test(
    text
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '')
      .replace(/#[^\n]*/g, '')
      .trim()
  )

export const loadDiagram = async file => {
  try {
    const text = await file.text()
    // DOT carries no curvature/grid settings, so the live ones are kept and
    // only the graph itself is replaced.
    let data
    let unpositioned
    if (looksLikeDot(text)) {
      const dot = fromDot(text)
      data = { ...snapshot(), ...dot }
      unpositioned = dot.unpositioned
    } else {
      data = JSON.parse(text)
      // A JSON diagram whose boxes carry no usable centre relies on the grid
      // fallback, same as a DOT file without pos.
      unpositioned =
        Array.isArray(data.boxes) &&
        data.boxes.length > 0 &&
        data.boxes.every(box => !finitePoint(box.center))
    }
    record()
    restore(data)
    saveNow()
    render()
    if (unpositioned) {
      toggleForce()
    }
    return true
  } catch {
    return false
  }
}

export const exportImage = () => {
  // Render and read synchronously in the same task: the WebGL drawing buffer
  // is only cleared at the next composite, so the pixels are still intact.
  render()
  download('geodetic.png', canvas.toDataURL('image/png'))
}
