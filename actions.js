// Commands shared by the toolbar, the keyboard and the pointer interactions.
import { boxes, links, resetToDefaults } from './objects'
import { addBox, removeBox, changeBoxText, rebuildBox } from './box'
import { addLink, removeLink } from './link'
import { curvature, setCurvature, getPoints, surfacePoint } from './math'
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

export const setCurvatureValue = value => {
  const next = clampCurvature(value)
  if (Math.abs(next - curvature) < 1e-6) {
    return
  }
  record()
  const oldCurvature = curvature
  setCurvature(next)
  reset(oldCurvature)
  render()
}

export const changeCurvature = delta => setCurvatureValue(curvature + delta)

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
