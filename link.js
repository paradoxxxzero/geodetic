import {
  BufferGeometry,
  BufferAttribute,
  StreamDrawUsage,
  LineBasicMaterial,
  MeshBasicMaterial,
  ConeGeometry,
  Color,
  LineSegments,
  Mesh,
  Vector3,
  DoubleSide,
  CanvasTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  SRGBColorSpace,
} from 'three'
import { curve, curveCount, getPoints } from './math'
import { makeTextTexture, scene, renderer } from './render'
import { links } from './objects'
import { disposeObject } from './dispose'
import { canvasColors, canvasTheme, selectionColor } from './theme'

const LINK_PRECISION = 1 / 50
const COUNT = curveCount(LINK_PRECISION)

// Arrowhead geometry and placement: the tip sits ARROW_GAP away from the
// target centre so the box never hides it.
const ARROW_LENGTH = 0.07
const ARROW_RADIUS = 0.022
const ARROW_GAP = 0.12
const LABEL_FONT = 96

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

export const createLink = link => {
  const positions = new Float32Array(3 * COUNT)
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new BufferAttribute(positions, 3).setUsage(StreamDrawUsage)
  )
  const index = []
  for (let i = 1; i < COUNT; i++) {
    index.push(i - 1, i)
  }
  geometry.setIndex(index)
  geometry.setDrawRange(0, index.length)

  const material = new LineBasicMaterial({
    linewidth: 4,
    color: new Color('#000000'),
    depthWrite: false,
  })

  const line = new LineSegments(geometry, material)
  line.renderOrder = 2

  link.line = line
  link.arrow = new Mesh(
    new ConeGeometry(ARROW_RADIUS, ARROW_LENGTH, 10),
    new MeshBasicMaterial({
      color: new Color('#000000'),
      depthTest: false,
      depthWrite: false,
    })
  )
  link.arrow.renderOrder = 2
  link.arrow.visible = false
  scene.add(link.arrow)
  ensureLinkLabel(link)
  updateLink(link)
}

export const updateLink = link => {
  const { line, boxes } = link
  const positions = line.geometry.attributes.position.array
  const p1p2 = curve(boxes[0].center, boxes[1].center, LINK_PRECISION)

  for (let i = 0; i < p1p2.length; i++) {
    const [x, y, z] = p1p2[i]
    positions[i * 3] = x
    positions[i * 3 + 1] = y
    positions[i * 3 + 2] = z
  }

  line.geometry.attributes.position.needsUpdate = true
  line.geometry.computeBoundingSphere()

  const selected = link.selected || boxes.every(box => box.selected)
  line.material.color.set(
    selected
      ? selectionColor
      : link.hovered
        ? canvasColors[canvasTheme].hover
        : (link.color ?? canvasColors[canvasTheme].line)
  )

  // Arrowhead: walk back from the target end until the tip is ARROW_GAP away
  // from the centre, then aim the cone along the geodesic tangent.
  if (link.arrow) {
    link.arrow.visible = Boolean(link.directed)
    if (link.directed) {
      const end = p1p2[p1p2.length - 1]
      let tip = end
      let acc = 0
      for (let i = p1p2.length - 1; i > 0; i--) {
        const [ax, ay, az] = p1p2[i]
        const [bx, by, bz] = p1p2[i - 1]
        acc += Math.hypot(ax - bx, ay - by, az - bz)
        if (acc >= ARROW_GAP) {
          tip = p1p2[i]
          break
        }
      }
      const dir = new Vector3(
        end[0] - tip[0],
        end[1] - tip[1],
        end[2] - tip[2]
      ).normalize()
      link.arrow.position.set(
        tip[0] - (dir.x * ARROW_LENGTH) / 2,
        tip[1] - (dir.y * ARROW_LENGTH) / 2,
        tip[2] - (dir.z * ARROW_LENGTH) / 2
      )
      link.arrow.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), dir)
      link.arrow.material.color.copy(line.material.color)
    }
  }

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
  if (link.arrow) {
    scene.remove(link.arrow)
    disposeObject(link.arrow)
    link.arrow = null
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
