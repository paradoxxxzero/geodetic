import { Mesh, Texture } from './gl/mesh'
import { gl, anisotropy, scene } from './gl/renderer'
import { hexToRgb } from './gl/color'
import { createRibbon, fillRibbon } from './ribbon'
import { createStrokeMaterial, getLineWidth } from './lines'
import { curve, curveCount, getPoints, cross } from './math'
import { arrowUnit, arrowPlacement, arrowScale, arrowStyle } from './arrow'
import { makeTextTexture, getPostStrength } from './render'
import { links } from './objects'
import { disposeObject } from './dispose'
import {
  canvasColors,
  canvasTheme,
  canvasStyle,
  canvasFont,
  selectionColor,
} from './theme'
import { wobble, seedOf } from './sketch'

const LINK_PRECISION = 1 / 50
const COUNT = curveCount(LINK_PRECISION)
const LABEL_FONT = 96

// Arrowheads sit a little outside the box border so the box (painted on top)
// never covers the head it points at.
const ARROW_GAP_FACTOR = 0.7

// Labels sit on the dark/light canvas backdrop, so their ink follows the
// canvas theme instead of the fixed black used for box text.
const labelColor = () =>
  `#${canvasColors[canvasTheme].line.toString(16).padStart(6, '0')}`

// Link colours may be a stored [r, g, b] array or a theme hex number.
const strokeColorOf = color => (Array.isArray(color) ? color : hexToRgb(color))

// (Re)build the label mesh when the link text changes; empty text removes it.
export const ensureLinkLabel = link => {
  if (link.label) {
    if (!link.labelMesh) {
      const { canvas, width, height, scale } = makeTextTexture(
        link.label,
        LABEL_FONT,
        null,
        labelColor(),
        canvasFont()
      )
      // getPoints returns corners TR, BR, BL, TL; match the UVs to that order.
      const labelMesh = new Mesh(gl, {
        positions: new Float32Array(12),
        uvs: new Float32Array([1, 1, 1, 0, 0, 0, 0, 1]),
        index: [0, 1, 2, 0, 2, 3],
      })
      labelMesh.material = {
        type: 'textured',
        texture: new Texture(gl, canvas, anisotropy),
        tint: [1, 1, 1, 1],
      }
      labelMesh.renderOrder = 2
      link.labelMesh = labelMesh
      link.labelSize = {
        width: (width / scale) * 0.001,
        height: (height / scale) * 0.001,
      }
      scene.add(labelMesh)
    }
  } else if (link.labelMesh) {
    scene.remove(link.labelMesh)
    disposeObject(link.labelMesh)
    link.labelMesh = null
  }
}

// Bake a unit arrowhead into world space: local +x points into the box, +y is
// the in-surface perpendicular, scaled by `scale` and translated to `tip`.
const transformArrow = (unit, placement, scale, out) => {
  const { tip, pointing, perp } = placement
  const z = cross(pointing, perp)
  const [sx, sy, sz] = scale
  for (let i = 0; i < unit.positions.length; i += 3) {
    const x = unit.positions[i] * sx
    const y = unit.positions[i + 1] * sy
    const zz = unit.positions[i + 2] * sz
    out[i] = tip[0] + pointing[0] * x + perp[0] * y + z[0] * zz
    out[i + 1] = tip[1] + pointing[1] * x + perp[1] * y + z[1] * zz
    out[i + 2] = tip[2] + pointing[2] * x + perp[2] * y + z[2] * zz
  }
}

// One arrowhead mesh per end, created lazily and rebuilt when the style
// changes (the vertex count differs per style). The unit geometry is shared
// from the arrow.js cache; only the baked positions live on the mesh.
const updateArrowEnd = (
  link,
  meshKey,
  styleKey,
  box,
  style,
  fromStart,
  geodesic,
  gap,
  lineColor
) => {
  const unit = arrowUnit(style)
  if (style === 'none' || !unit) {
    if (link[meshKey]) {
      link[meshKey].visible = false
    }
    return
  }
  const placement = arrowPlacement(geodesic, box, fromStart, gap)
  if (!placement) {
    if (link[meshKey]) {
      link[meshKey].visible = false
    }
    return
  }
  if (!link[meshKey] || link[styleKey] !== style) {
    if (link[meshKey]) {
      scene.remove(link[meshKey])
      link[meshKey].dispose()
    }
    const mesh = new Mesh(gl, {
      positions: new Float32Array(unit.positions),
      index: unit.indices,
    })
    mesh.material = createStrokeMaterial('#000000')
    mesh.renderOrder = 3
    link[meshKey] = mesh
    link[styleKey] = style
    scene.add(mesh)
  }
  const mesh = link[meshKey]
  mesh.visible = true
  transformArrow(
    unit,
    placement,
    arrowScale(style, getLineWidth()),
    mesh.positionArray
  )
  mesh.setPositions(mesh.positionArray)
  mesh.material.color = [...lineColor]
}

export const createLink = link => {
  // Open ribbon along the geodesic; fans at the two ends round the caps
  // (they sit under the boxes anyway).
  const line = new Mesh(
    gl,
    createRibbon({
      samples: COUNT,
      closed: false,
      fans: [0, COUNT - 1],
    })
  )
  line.material = createStrokeMaterial('#000000')
  line.renderOrder = 2

  link.line = line
  // Older saves carry a single `directed` flag; map it onto the two ends.
  if (link.head === undefined && link.tail === undefined) {
    link.head = link.directed ? 'arrow' : 'none'
    link.tail = 'none'
  }
  link.head = arrowStyle(link.head)
  link.tail = arrowStyle(link.tail)
  link.headMesh = null
  link.tailMesh = null
  link.headStyle = null
  link.tailStyle = null
  scene.add(line)
  ensureLinkLabel(link)
  updateLink(link)
}

export const updateLink = link => {
  const { line, boxes } = link
  const p1p2 = curve(boxes[0].center, boxes[1].center, LINK_PRECISION)

  // Grid paper sketches links with a thicker marker stroke; the wobble tapers
  // to zero at the ends so the line stays attached to its boxes and arrowheads
  // (which aim along the true geodesic, p1p2, not the wobbled copy). The FX
  // slider scales the wobble amplitude like the box borders do.
  const paper = canvasStyle === 'paper'
  const half = (paper ? getLineWidth() * 1.7 : getLineWidth()) / 2
  const drawn = paper
    ? wobble(
        p1p2,
        seedOf(`${boxes[0].text}->${boxes[1].text}`),
        half * 3 * getPostStrength(),
        false,
        true
      )
    : p1p2
  fillRibbon(line, drawn, {
    halfWidth: half,
    closed: false,
    fanIndices: [0, COUNT - 1],
  })

  const selected = link.selected || boxes.every(box => box.selected)
  line.material.color = strokeColorOf(
    selected
      ? selectionColor
      : link.hovered
        ? canvasColors[canvasTheme].hover
        : (link.color ?? canvasColors[canvasTheme].line)
  )

  // Arrowheads: each end gets its chosen style, placed just outside its box
  // and aimed along the geodesic (see arrow.js for the placement maths).
  const gap = getLineWidth() * ARROW_GAP_FACTOR
  updateArrowEnd(
    link,
    'headMesh',
    'headStyle',
    link.boxes[1],
    link.head,
    false,
    p1p2,
    gap,
    line.material.color
  )
  updateArrowEnd(
    link,
    'tailMesh',
    'tailStyle',
    link.boxes[0],
    link.tail,
    true,
    p1p2,
    gap,
    line.material.color
  )

  // Label sits on the surface at the geodesic midpoint.
  if (link.labelMesh) {
    const mid = p1p2[Math.floor(p1p2.length / 2)]
    const corners = getPoints(mid, link.labelSize.width, link.labelSize.height)
    const labelPositions = link.labelMesh.positionArray
    corners.forEach(([x, y, z], i) => {
      labelPositions[i * 3] = x
      labelPositions[i * 3 + 1] = y
      labelPositions[i * 3 + 2] = z
    })
    link.labelMesh.setPositions(labelPositions)
  }
}

export const addLink = link => {
  createLink(link)
  links.push(link)
}

export const removeLink = link => {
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
  links.splice(links.indexOf(link), 1)
}

// Re-rasterise labels with the new ink colour when the canvas theme flips.
// Registered from main.js: link.js and render.js import each other, so a
// module-scope call into render.js would hit the temporal dead zone.
export const rebuildLinkLabels = () => {
  links.forEach(link => {
    if (link.labelMesh) {
      scene.remove(link.labelMesh)
      disposeObject(link.labelMesh)
      link.labelMesh = null
    }
  })
  links.forEach(ensureLinkLabel)
}
