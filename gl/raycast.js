// Raycasting for picking, replacing Three.js Raycaster. A ray is
// { origin, direction } with plain-array members; intersectObjects() walks the
// CPU-side triangle soup of each mesh (bounding-sphere culled) and returns hits
// sorted by distance, like the Three.js API the interaction code expects.

import { v3add, v3scale, rayFromNdc, rayTriangle, raySphere } from './math'

export class Raycaster {
  constructor() {
    this.ray = { origin: [0, 0, 0], direction: [0, 0, 1] }
  }

  setFromCamera(ndc, camera) {
    const { origin, direction } = rayFromNdc(
      camera.invViewProj,
      camera.position,
      ndc
    )
    this.ray.origin = origin
    this.ray.direction = direction
    return this.ray
  }

  intersectObjects(meshes) {
    const { origin, direction } = this.ray
    const hits = []
    meshes.forEach(mesh => {
      if (!mesh.visible || !mesh.positionArray) {
        return
      }
      const positions = mesh.positionArray
      const index = mesh.indexArray
      const sphere = boundingSphere(positions)
      if (
        !sphere ||
        raySphere(origin, direction, sphere.center, sphere.radius) < 0
      ) {
        return
      }
      const triCount = index ? index.length / 3 : positions.length / 9
      for (let i = 0; i < triCount; i++) {
        const ia = index ? index[i * 3] : i * 3
        const ib = index ? index[i * 3 + 1] : i * 3 + 1
        const ic = index ? index[i * 3 + 2] : i * 3 + 2
        const a = [
          positions[ia * 3],
          positions[ia * 3 + 1],
          positions[ia * 3 + 2],
        ]
        const b = [
          positions[ib * 3],
          positions[ib * 3 + 1],
          positions[ib * 3 + 2],
        ]
        const c = [
          positions[ic * 3],
          positions[ic * 3 + 1],
          positions[ic * 3 + 2],
        ]
        const t = rayTriangle(origin, direction, a, b, c)
        if (t >= 0) {
          hits.push({
            distance: t,
            point: v3add(origin, v3scale(direction, t)),
            object: mesh,
          })
        }
      }
    })
    hits.sort((x, y) => x.distance - y.distance)
    return hits
  }
}

const boundingSphere = positions => {
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (let i = 0; i < positions.length; i += 3) {
    minX = Math.min(minX, positions[i])
    minY = Math.min(minY, positions[i + 1])
    minZ = Math.min(minZ, positions[i + 2])
    maxX = Math.max(maxX, positions[i])
    maxY = Math.max(maxY, positions[i + 1])
    maxZ = Math.max(maxZ, positions[i + 2])
  }
  const center = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2]
  let radius = 0
  for (let i = 0; i < positions.length; i += 3) {
    const dx = positions[i] - center[0]
    const dy = positions[i + 1] - center[1]
    const dz = positions[i + 2] - center[2]
    radius = Math.max(radius, Math.hypot(dx, dy, dz))
  }
  return { center, radius }
}
