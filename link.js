import {
  BufferGeometry,
  BufferAttribute,
  StreamDrawUsage,
  MeshBasicMaterial,
  Color,
  Matrix4,
  Mesh,
  Vector3,
  DoubleSide,
  CanvasTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  SRGBColorSpace,
} from 'three'
import { createRibbonGeometry, fillRibbon } from './ribbon'
import { createStrokeMaterial, getLineWidth } from './lines'
import { curve, curveCount, getPoints, cross } from './math'
import { arrowGeometry, arrowPlacement, arrowScale, arrowStyle } from './arrow'
import { makeTextTexture, scene, renderer } from './render'
import { links } from './objects'
import { disposeObject } from './dispose'
import { canvasColors, canvasTheme, selectionColor } from './theme'

const LINK_PRECISION = 1 / 50
const COUNT = curveCount(LINK_PRECISION)
const LABEL_FONT = 96

// Arrowheads sit a little outside the box border so the box (painted on top)
// never covers the head it points at.
const ARROW_GAP_FACTOR = 0.7

const configureTexture = texture => {
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
}

// Labels sit on the dark/light canvas backdrop, so their ink follows the
// canvas theme instead of the fixed black used for box text.
const labelColor = () =>
  `#${canvasColors[canvasTheme].line.toString(16).padStart(6, '0')}`

// (Re)build the label mesh when the link text changes; empty text removes it.
export const ensureLinkLabel = link => {
  if (link.label) {
    if (!link.labelMesh) {
      const { canvas, width, height, scale } = makeTextTexture(
        link.label,
        LABEL_FONT,
        null,
        labelColor()
      )
      const geometry = new BufferGeometry()
      geometry.setAttribute(
        'position',
        new BufferAttribute(new Float32Array(12), 3).setUsage(StreamDrawUsage)
      )
      // getPoints returns corners TR, BR, BL, TL; match the UVs to that order.
      geometry.setAttribute(
        'uv',
        new BufferAttribute(new Float32Array([1, 1, 1, 0, 0, 0, 0, 1]), 2)
      )
      geometry.setIndex([0, 1, 2, 0, 2, 3])
      const material = new MeshBasicMaterial({
        map: new CanvasTexture(canvas),
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: DoubleSide,
      })
      configureTexture(material.map)
      link.labelMesh = new Mesh(geometry, material)
      link.labelMesh.renderOrder = 2
      link.labelSize = {
        width: (width / scale) * 0.001,
        height: (height / scale) * 0.001,
      }
      scene.add(link.labelMesh)
    }
  } else if (link.labelMesh) {
    scene.remove(link.labelMesh)
    disposeObject(link.labelMesh)
    link.labelMesh = null
  }
}

// One arrowhead mesh per end; the geometry is swapped for the chosen style and
// shared from the arrow.js cache, so it is never disposed here.
const createArrowMesh = () => {
  const mesh = new Mesh(
    arrowGeometry('arrow'),
    new MeshBasicMaterial({
      color: new Color('#000000'),
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: DoubleSide,
    })
  )
  mesh.renderOrder = 3
  mesh.visible = false
  mesh.userData.style = 'arrow'
  return mesh
}

export const createLink = link => {
  // Open ribbon along the geodesic; fans at the two ends round the caps
  // (they sit under the boxes anyway).
  const geometry = createRibbonGeometry({
    samples: COUNT,
    closed: false,
    fans: [0, COUNT - 1],
  })
  const material = createStrokeMaterial('#000000')

  const line = new Mesh(geometry, material)
  line.renderOrder = 2

  link.line = line
  // Older saves carry a single `directed` flag; map it onto the two ends.
  if (link.head === undefined && link.tail === undefined) {
    link.head = link.directed ? 'arrow' : 'none'
    link.tail = 'none'
  }
  link.head = arrowStyle(link.head)
  link.tail = arrowStyle(link.tail)
  link.headMesh = createArrowMesh()
  link.tailMesh = createArrowMesh()
  scene.add(link.headMesh)
  scene.add(link.tailMesh)
  ensureLinkLabel(link)
  updateLink(link)
}

const arrowBasis = new Matrix4()
const updateArrowEnd = (mesh, box, style, fromStart, geodesic, gap, line) => {
  if (!mesh) {
    return
  }
  if (style === 'none') {
    mesh.visible = false
    return
  }
  const placement = arrowPlacement(geodesic, box, fromStart, gap)
  if (!placement) {
    mesh.visible = false
    return
  }
  mesh.visible = true
  if (mesh.userData.style !== style) {
    mesh.geometry = arrowGeometry(style)
    mesh.userData.style = style
  }
  const [sx, sy, sz] = arrowScale(style, getLineWidth())
  mesh.scale.set(sx, sy, sz)
  // Local +x points into the box, +y is the in-surface perpendicular.
  arrowBasis.makeBasis(
    new Vector3(...placement.pointing),
    new Vector3(...placement.perp),
    new Vector3(...cross(placement.pointing, placement.perp))
  )
  mesh.quaternion.setFromRotationMatrix(arrowBasis)
  mesh.position.set(...placement.tip)
  mesh.material.color.copy(line.material.color)
}

export const updateLink = link => {
  const { line, boxes } = link
  const p1p2 = curve(boxes[0].center, boxes[1].center, LINK_PRECISION)

  fillRibbon(line.geometry, p1p2, {
    halfWidth: getLineWidth() / 2,
    closed: false,
    fanIndices: [0, COUNT - 1],
  })

  const selected = link.selected || boxes.every(box => box.selected)
  line.material.color.set(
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
    link.headMesh,
    link.boxes[1],
    link.head,
    false,
    p1p2,
    gap,
    line
  )
  updateArrowEnd(link.tailMesh, link.boxes[0], link.tail, true, p1p2, gap, line)

  // Label sits on the surface at the geodesic midpoint.
  if (link.labelMesh) {
    const mid = p1p2[Math.floor(p1p2.length / 2)]
    const corners = getPoints(mid, link.labelSize.width, link.labelSize.height)
    const labelPositions = link.labelMesh.geometry.attributes.position.array
    corners.forEach(([x, y, z], i) => {
      labelPositions[i * 3] = x
      labelPositions[i * 3 + 1] = y
      labelPositions[i * 3 + 2] = z
    })
    link.labelMesh.geometry.attributes.position.needsUpdate = true
    link.labelMesh.geometry.computeBoundingSphere()
  }
}

export const addLink = link => {
  createLink(link)
  scene.add(link.line)
  links.push(link)
}

export const removeLink = link => {
  scene.remove(link.line)
  disposeObject(link.line)
  // Arrowhead geometries are shared from the arrow.js cache; only the
  // per-mesh material is ours to release.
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
