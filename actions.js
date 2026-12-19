// Commands shared by the toolbar, the keyboard and the pointer interactions.
import { boxes, links, resetToDefaults } from './objects'
import { addBox, removeBox, changeBoxText, rebuildBox, updateBox } from './box'
import { addLink, removeLink } from './link'
import {
  curvature,
  setCurvature,
  getPoints,
  surfacePoint,
  xy,
  chartOf,
} from './math'
import { render, reset, set, clearScene, renderer, toggleFog } from './render'
import { grid } from './grid'
import { surface } from './surface'
import { askText } from './dialog'
import { record, undo, redo, saveNow } from './history'
import { restore, snapshot } from './state'

const selectedBoxes = () => boxes.filter(box => box.selected)
const selectedLinks = () => links.filter(link => link.selected)

export const hexRgb = hex =>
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
    color: [Math.random(), Math.random(), Math.random()],
    fontSize: 256,
  })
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
    color: [Math.random(), Math.random(), Math.random()],
    fontSize: 256,
  })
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
    box.points = getPoints(box.center, box.width, box.height)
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
}

export const changeCurvature = (delta, shouldRecord = true) =>
  setCurvatureValue(curvature + delta, shouldRecord)

export const cycleCurvature = () => {
  setCurvatureValue(curvature === -1 ? 0 : curvature === 0 ? 1 : -1)
}

export const toggleGrid = () => {
  grid.visible = !grid.visible
  render()
}

export const toggleSurface = () => {
  surface.visible = !surface.visible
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
    box.mesh.material.color.fromArray(color)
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

// Move a box to a chart-space position, rebuilding its corners. Orientation is
// reset to axis-aligned; align/distribute are layout tidying actions.
const moveBoxToChart = (box, u, v) => {
  box.center = xy([u, v])
  box.points = getPoints(box.center, box.width, box.height)
  updateBox(box)
}

export const alignSelected = mode => {
  const selected = selectedBoxes()
  if (selected.length < 2) {
    return
  }
  record()
  const charts = selected.map(box => chartOf(box.center))
  const us = charts.map(chart => chart[0])
  const vs = charts.map(chart => chart[1])
  const mean = values => values.reduce((a, b) => a + b, 0) / values.length
  let targetU = null
  let targetV = null
  if (mode === 'left') targetU = Math.min(...us)
  if (mode === 'right') targetU = Math.max(...us)
  if (mode === 'hcenter') targetU = mean(us)
  if (mode === 'top') targetV = Math.max(...vs)
  if (mode === 'bottom') targetV = Math.min(...vs)
  if (mode === 'vmiddle') targetV = mean(vs)
  selected.forEach((box, i) => {
    moveBoxToChart(
      box,
      targetU === null ? charts[i][0] : targetU,
      targetV === null ? charts[i][1] : targetV
    )
  })
  render()
}

export const distributeSelected = mode => {
  const selected = selectedBoxes()
  if (selected.length < 3) {
    return
  }
  record()
  const horizontal = mode === 'h'
  const axis = chart => (horizontal ? chart[0] : chart[1])
  const sorted = [...selected].sort(
    (a, b) => axis(chartOf(a.center)) - axis(chartOf(b.center))
  )
  const first = axis(chartOf(sorted[0].center))
  const last = axis(chartOf(sorted[sorted.length - 1].center))
  const step = (last - first) / (sorted.length - 1)
  sorted.forEach((box, i) => {
    const target = first + step * i
    const [u, v] = chartOf(box.center)
    moveBoxToChart(box, horizontal ? target : u, horizontal ? v : target)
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

const cloneBox = (box, du, dv) => {
  const [u, v] = chartOf(box.center)
  const copy = {
    text: box.text,
    center: xy([u + du, v + dv]),
    color: [...box.color],
    fontSize: box.fontSize ?? 256,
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
    color: [...box.color],
    fontSize: box.fontSize ?? 256,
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
}

export const saveDiagram = () => {
  saveNow()
  const blob = new Blob([JSON.stringify(snapshot(), null, 2)], {
    type: 'application/json',
  })
  download('geodetic-diagram.json', URL.createObjectURL(blob), true)
}

export const loadDiagram = async file => {
  try {
    const data = JSON.parse(await file.text())
    record()
    restore(data)
    saveNow()
    render()
    return true
  } catch {
    return false
  }
}

export const exportImage = () => {
  render()
  download('geodetic.png', renderer.domElement.toDataURL('image/png'))
}
