import {
  BufferGeometry,
  BufferAttribute,
  StreamDrawUsage,
  DoubleSide,
  Mesh,
  Color,
  MeshBasicMaterial,
  CanvasTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  SRGBColorSpace,
} from 'three'
import { createRibbonGeometry, fillRibbon } from './ribbon'
import { createStrokeMaterial, getLineWidth } from './lines'
import { curve, curveCount, surfacePoint } from './math'
import {
  boxShape,
  shapeTessellation,
  circleFaceUVs,
  outlinePoints,
} from './shapes'
import { DEFAULT_FONT } from './fonts'
import { makeTextTexture, scene, renderer } from './render'
import { boxes } from './objects'
import { disposeObject } from './dispose'
import { canvasColors, canvasTheme, selectionColor } from './theme'

const BOX_PRECISION = 1 / 25
const EDGE = curveCount(BOX_PRECISION)
const FIRST_LAYER = 10
// Corner indices in the deduped border loop: p1, p2, p3, p4.
const BOX_CORNERS = [0, EDGE - 1, 2 * (EDGE - 1), 3 * (EDGE - 1)]
// The point shape is a dot, not a label: a fixed small size, no text texture.
const POINT_SIZE = 0.06

// Rectangular faces keep the geodesic EDGE x EDGE grid, so the triangle
// topology is the same for every box; build it once and share it.
const buildRectangularIndex = () => {
  const index = []
  for (let i = 1; i < EDGE; i++) {
    for (let j = 1; j < EDGE; j++) {
      const a = (i - 1) * EDGE + j - 1
      const b = i * EDGE + j - 1
      const c = (i - 1) * EDGE + j
      const d = i * EDGE + j
      index.push(a, b, c, c, b, d)
    }
  }
  return index
}
const RECTANGULAR_INDEX = buildRectangularIndex()

// Paint order: unselected boxes keep their creation order, then every selected
// face rises above all unselected boxes, and selected borders sit on top.
export const updateLayers = () => {
  const unselected = boxes.filter(box => !box.selected)
  const selected = boxes.filter(box => box.selected)
  let order = FIRST_LAYER

  unselected.forEach(box => {
    box.mesh.renderOrder = order++
    box.line.renderOrder = order++
  })
  selected.forEach(box => {
    box.mesh.renderOrder = order++
  })
  selected.forEach(box => {
    box.line.renderOrder = order++
  })
}

// The label colour is baked into the face texture, so the face colour has to be
// baked too (the material colour then goes white). box.color has always been
// fed to material.color as a linear value that the renderer encodes on output,
// which reads brighter than the sRGB value itself; baking the face through the
// same sRGB encode reproduces that look exactly, so only the label changes.
const linearToSrgb = channel =>
  channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055
const rgbToHex = (color = [0, 0, 0]) =>
  '#' +
  color
    .map(channel =>
      Math.round(Math.min(1, Math.max(0, channel)) * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')
const BLACK = [0, 0, 0]

export const createBox = box => {
  box.shape = boxShape(box.shape)
  // The shape the geometry was actually built with; rebuildBox() compares
  // against it to decide whether the old outline may be rescaled.
  box.shapeBuilt = box.shape
  // Every box carries a label font; older saves and hand-built objects may not,
  // so fall back to the default here (the single choke point for creation).
  box.font = box.font || DEFAULT_FONT
  const rectangular = box.shape === 'box'
  const isPoint = box.shape === 'point'
  let canvas = null
  let textureAspect = 1
  if (isPoint) {
    box.width = POINT_SIZE
    box.height = POINT_SIZE
  } else {
    // Both colours are baked into the texture: the face (through the sRGB
    // encode, to keep the legacy look) and the label (fontcolor, accurate).
    const faceHex = rgbToHex(box.color.map(linearToSrgb))
    const textHex = rgbToHex(box.textColor ?? BLACK)
    const texture = makeTextTexture(
      box.text,
      box.fontSize,
      faceHex,
      textHex,
      box.font
    )
    canvas = texture.canvas
    textureAspect = texture.width / texture.height
    // The texture is supersampled; divide the pixel size back down so the box
    // keeps its world dimensions.
    const boxRatio = 0.001 / texture.scale
    box.width = texture.width * boxRatio
    box.height = texture.height * boxRatio
  }
  // The local tessellation (outline, fans, triangles, UVs) is shared per shape;
  // only the surface positions below are per-box. A circle is drawn with a
  // uniform radius, so its label needs an aspect-correct rectangle instead of
  // the shared square (see circleFaceUVs).
  const tess = shapeTessellation(box.shape)
  const { outline, fans, tris } = tess
  const faceUVs =
    box.shape === 'circle' && canvas
      ? circleFaceUVs(outline, textureAspect)
      : tess.uvs
  box.points = outlinePoints(
    box.shape,
    box.center,
    box.width,
    box.height,
    outline
  )
  box.fans = rectangular ? BOX_CORNERS : fans

  // Rectangular boxes keep the geodesic EDGE x EDGE grid (each edge and each
  // cross-section sampled, so the face follows the quadric); every other shape
  // is an ear-clipped fan over its outline, whose vertices sit on the surface.
  // Buffers and topology are allocated once; only positions change when the
  // diagram is transformed.
  const vertexCount = rectangular ? EDGE * EDGE : outline.length
  const positions = new Float32Array(3 * vertexCount)
  const uvs = new Float32Array(2 * vertexCount)
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new BufferAttribute(positions, 3).setUsage(StreamDrawUsage)
  )
  geometry.setAttribute(
    'uv',
    new BufferAttribute(uvs, 2).setUsage(StreamDrawUsage)
  )

  if (rectangular) {
    geometry.setIndex(RECTANGULAR_INDEX)
    geometry.setDrawRange(0, RECTANGULAR_INDEX.length)
  } else {
    geometry.setIndex(tris)
    geometry.setDrawRange(0, tris.length)
    uvs.set(faceUVs)
    geometry.attributes.uv.needsUpdate = true
  }

  // The border is a closed ribbon loop of the outline; fans at the sharp
  // corners keep the joins round at any width.
  const lineGeometry = createRibbonGeometry({
    samples: rectangular ? 4 * EDGE - 3 : outline.length,
    closed: true,
    fans: box.fans,
  })

  // Boxes all live on the same surface, so depth cannot order them reliably;
  // updateLayers() assigns a stable paint order before each render.
  const material = new MeshBasicMaterial({
    side: DoubleSide,
    // A baked face texture carries the colour, so the material is white; the
    // point shape has no texture and keeps the face colour directly.
    color: canvas ? new Color(0xffffff) : new Color().fromArray(box.color),
    map: canvas ? new CanvasTexture(canvas) : null,
    transparent: true,
    opacity: 1,
    depthTest: false,
    depthWrite: false,
  })
  if (material.map) {
    // Crisp text at any zoom: supersampled texture, mipmaps for downscaling
    // and anisotropic filtering for the oblique surface view.
    material.map.needsUpdate = true
    material.map.colorSpace = SRGBColorSpace
    material.map.minFilter = LinearMipmapLinearFilter
    material.map.magFilter = LinearFilter
    material.map.generateMipmaps = true
    material.map.anisotropy = renderer.capabilities.getMaxAnisotropy()
  }
  const lineMaterial = createStrokeMaterial('#000000')

  const boxMesh = new Mesh(geometry, material)
  const boxLine = new Mesh(lineGeometry, lineMaterial)
  boxMesh.add(boxLine)

  box.mesh = boxMesh
  box.line = boxLine
  updateBox(box)
}

export const updateBox = box => {
  const { mesh, line, points } = box

  const positions = mesh.geometry.attributes.position.array

  if (box.shape !== 'box') {
    // The face vertices are the outline points themselves; the border ribbon
    // loops the same outline with fans at its sharp corners.
    points.forEach(([x, y, z], i) => {
      positions[i * 3] = x
      positions[i * 3 + 1] = y
      positions[i * 3 + 2] = z
    })
    mesh.geometry.attributes.position.needsUpdate = true
    mesh.geometry.computeBoundingSphere()
    fillRibbon(line.geometry, points, {
      halfWidth: getLineWidth() / 2,
      closed: true,
      fanIndices: box.fans,
    })
    line.material.color.set(
      box.selected
        ? selectionColor
        : box.hovered
          ? canvasColors[canvasTheme].hover
          : canvasColors[canvasTheme].line
    )
    return
  }

  const uvs = mesh.geometry.attributes.uv.array

  const [p1, p2, p3, p4] = points
  const p1p2 = curve(p1, p2, BOX_PRECISION)
  const p2p3 = curve(p2, p3, BOX_PRECISION)
  const p3p4 = curve(p3, p4, BOX_PRECISION)
  const p4p1 = curve(p4, p1, BOX_PRECISION)
  const p4p3 = [...p3p4].reverse()

  // Drop the duplicated corner where consecutive edges meet; the ribbon
  // closes the loop itself and fans the four corners.
  const borders = p1p2
    .concat(p2p3.slice(1))
    .concat(p3p4.slice(1))
    .concat(p4p1.slice(1))
  fillRibbon(line.geometry, borders, {
    halfWidth: getLineWidth() / 2,
    closed: true,
    fanIndices: BOX_CORNERS,
  })

  for (let i = 0; i < EDGE; i++) {
    const pco = curve(p1p2[i], p4p3[i], BOX_PRECISION)
    for (let j = 0; j < EDGE; j++) {
      const [x, y, z] = pco[j]
      const pos = i * EDGE + j
      uvs[pos * 2 + 1] = 1 - i / (EDGE - 1)
      uvs[pos * 2] = 1 - j / (EDGE - 1)
      positions[pos * 3] = x
      positions[pos * 3 + 1] = y
      positions[pos * 3 + 2] = z
    }
  }

  mesh.geometry.attributes.position.needsUpdate = true
  mesh.geometry.attributes.uv.needsUpdate = true
  mesh.geometry.computeBoundingSphere()

  line.material.color.set(
    box.selected
      ? selectionColor
      : box.hovered
        ? canvasColors[canvasTheme].hover
        : canvasColors[canvasTheme].line
  )
}

export const addBox = box => {
  createBox(box)
  scene.add(box.mesh)
  boxes.push(box)
  updateLayers()
}

export const removeBox = box => {
  scene.remove(box.mesh)
  disposeObject(box.mesh)
  boxes.splice(boxes.indexOf(box), 1)
}

// Recreate the texture/geometry after a style change while keeping the
// box's orientation (its geodesic corner points) intact. The corners are
// rescaled radially from the centre by the new/old width ratio, so a font
// size or text change resizes the box without snapping its rotation.
export const rebuildBox = box => {
  const oldPoints = box.points?.map(point => [...point])
  const oldWidth = box.width
  // The shape the current geometry was built with, not the (possibly just
  // changed) box.shape.
  const oldShape = box.shapeBuilt ?? boxShape(box.shape)
  scene.remove(box.mesh)
  disposeObject(box.mesh)
  createBox(box)
  // Rescale the old outline radially when only the size/text changed; a shape
  // change must keep the new outline createBox() just derived.
  if (oldPoints && oldWidth && oldShape === box.shape) {
    const scale = box.width / oldWidth
    const [cx, cy, cz] = box.center
    box.points = oldPoints.map(([x, y, z]) =>
      surfacePoint({
        x: cx + scale * (x - cx),
        y: cy + scale * (y - cy),
        z: cz + scale * (z - cz),
      })
    )
    updateBox(box)
  }
  scene.add(box.mesh)
  updateLayers()
}

export const changeBoxText = (box, text) => {
  box.text = text
  rebuildBox(box)
}
