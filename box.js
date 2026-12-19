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
import { Line2 } from 'three/examples/jsm/lines/Line2'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry'
import { createLineMaterial } from './lines'
import { curve, curveCount, getPoints, surfacePoint } from './math'
import { makeTextTexture, scene, renderer } from './render'
import { boxes } from './objects'
import { disposeObject } from './dispose'
import { canvasColors, canvasTheme, selectionColor } from './theme'

const BOX_PRECISION = 1 / 25
const EDGE = curveCount(BOX_PRECISION)
const FIRST_LAYER = 10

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

export const createBox = box => {
  const { canvas, width, height, scale } = makeTextTexture(
    box.text,
    box.fontSize
  )
  // The texture is supersampled; divide the pixel size back down so the box
  // keeps its world dimensions.
  const boxRatio = 0.001 / scale
  box.width = width * boxRatio
  box.height = height * boxRatio
  box.points = getPoints(box.center, box.width, box.height)

  // Each edge and each cross-section has EDGE samples, so a box is always an
  // EDGE x EDGE grid. Allocate the buffers and topology once; only positions
  // and UVs change when the diagram is transformed.
  const positions = new Float32Array(3 * EDGE * EDGE)
  const uvs = new Float32Array(2 * EDGE * EDGE)
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new BufferAttribute(positions, 3).setUsage(StreamDrawUsage)
  )
  geometry.setAttribute(
    'uv',
    new BufferAttribute(uvs, 2).setUsage(StreamDrawUsage)
  )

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
  geometry.setIndex(index)
  geometry.setDrawRange(0, index.length)

  // The border is a closed loop of the four edges with the shared corners
  // dropped (zero-length segments would break Line2's quad expansion):
  // 4 * EDGE - 3 distinct points, plus the first one repeated to close it.
  const lineGeometry = new LineGeometry()
  lineGeometry.setPositions(new Float32Array(3 * (4 * EDGE - 2)))
  lineGeometry.attributes.instanceStart.data.setUsage(StreamDrawUsage)

  // Boxes all live on the same surface, so depth cannot order them reliably;
  // updateLayers() assigns a stable paint order before each render.
  const material = new MeshBasicMaterial({
    side: DoubleSide,
    color: new Color().fromArray(box.color),
    map: new CanvasTexture(canvas),
    transparent: true,
    opacity: 1,
    depthTest: false,
    depthWrite: false,
  })
  // Crisp text at any zoom: supersampled texture, mipmaps for downscaling and
  // anisotropic filtering for the oblique surface view.
  material.map.needsUpdate = true
  material.map.colorSpace = SRGBColorSpace
  material.map.minFilter = LinearMipmapLinearFilter
  material.map.magFilter = LinearFilter
  material.map.generateMipmaps = true
  material.map.anisotropy = renderer.capabilities.getMaxAnisotropy()
  const lineMaterial = createLineMaterial(new Color('#000000'), {
    transparent: true,
    opacity: 1,
    depthTest: false,
    depthWrite: false,
  })

  const boxMesh = new Mesh(geometry, material)
  const boxLine = new Line2(lineGeometry, lineMaterial)
  boxMesh.add(boxLine)

  box.mesh = boxMesh
  box.line = boxLine
  updateBox(box)
}

export const updateBox = box => {
  const { mesh, line, points } = box

  const positions = mesh.geometry.attributes.position.array
  const uvs = mesh.geometry.attributes.uv.array

  const [p1, p2, p3, p4] = points
  const p1p2 = curve(p1, p2, BOX_PRECISION)
  const p2p3 = curve(p2, p3, BOX_PRECISION)
  const p3p4 = curve(p3, p4, BOX_PRECISION)
  const p4p1 = curve(p4, p1, BOX_PRECISION)
  const p4p3 = [...p3p4].reverse()

  // Drop the duplicated corner where consecutive edges meet, then close the
  // loop by pairing the last point with the first.
  const borders = p1p2
    .concat(p2p3.slice(1))
    .concat(p3p4.slice(1))
    .concat(p4p1.slice(1))
  const segments = line.geometry.attributes.instanceStart.data.array
  for (let k = 0; k < borders.length; k++) {
    const [x, y, z] = borders[k]
    const [nx, ny, nz] = borders[(k + 1) % borders.length]
    const at = k * 6
    segments[at] = x
    segments[at + 1] = y
    segments[at + 2] = z
    segments[at + 3] = nx
    segments[at + 4] = ny
    segments[at + 5] = nz
  }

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
  line.geometry.attributes.instanceStart.data.needsUpdate = true
  // The box bounds come from the zeroed allocation in setPositions(); refresh
  // them with the positions so culling and raycasting see the real extent.
  line.geometry.computeBoundingBox()
  line.geometry.computeBoundingSphere()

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
  scene.remove(box.mesh)
  disposeObject(box.mesh)
  createBox(box)
  if (oldPoints && oldWidth) {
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
