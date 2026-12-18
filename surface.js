import {
  MeshLambertMaterial,
  DoubleSide,
  BufferGeometry,
  BufferAttribute,
  Mesh,
} from 'three'
import { curvature, xy, chartExtent } from './math'

export let surface

// The backdrop is the quadric k(x²+y²)+z²=1 sampled over the chart domain, so
// it morphs continuously hyperboloid (k<0) -> plane (k=0) -> sphere (k>0).
// chartExtent() keeps the square patch inside the region where xy() is real and
// large enough that the curved sheets still fill the camera's disk.
export const createSurface = () => {
  const res = 100
  const extent = chartExtent(curvature)
  const positions = new Float32Array(3 * res * res)
  const index = []

  for (let i = 0; i < res; i++) {
    for (let j = 0; j < res; j++) {
      const u = ((i / (res - 1)) * 2 - 1) * extent
      const v = ((j / (res - 1)) * 2 - 1) * extent
      const [x, y, z] = xy([u, v])
      const at = 3 * (i * res + j)
      positions[at] = x
      positions[at + 1] = y
      positions[at + 2] = z
      if (i > 0 && j < res - 1) {
        index.push((i - 1) * res + j, i * res + j, (i - 1) * res + j + 1)
        index.push(i * res + j, i * res + j + 1, (i - 1) * res + j + 1)
      }
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setIndex(index)
  geometry.setDrawRange(0, index.length)
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()

  const material = new MeshLambertMaterial({
    side: DoubleSide,
    color: 0x0044ff,
    transparent: true,
    opacity: 0.1,
    // The surface is a backdrop: never let it hide the diagram drawn on it.
    depthWrite: false,
  })

  surface = new Mesh(geometry, material)
  surface.renderOrder = -1
  surface.visible = false
  return surface
}
