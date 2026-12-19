import {
  BufferGeometry,
  BufferAttribute,
  StreamDrawUsage,
  LineBasicMaterial,
  Color,
  LineSegments,
} from 'three'
import { curve, curveCount } from './math'
import { scene } from './render'
import { links } from './objects'
import { disposeObject } from './dispose'
import { canvasColors, canvasTheme, selectionColor } from './theme'

const LINK_PRECISION = 1 / 50
const COUNT = curveCount(LINK_PRECISION)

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
}

export const addLink = link => {
  createLink(link)
  scene.add(link.line)
  links.push(link)
}

export const removeLink = link => {
  scene.remove(link.line)
  disposeObject(link.line)
  links.splice(links.indexOf(link), 1)
}
