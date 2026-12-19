// Stroke ribbons: the geometry behind links, box borders and drag previews.
//
// Line2 expands each segment into a screen-space quad, which collapses and
// breaks up where a segment is heavily foreshortened (oblique camera angles)
// and leaves notches at corners once the width grows. A ribbon instead hugs
// the surface: the centreline is offset by ±halfWidth along the in-surface
// perpendicular (the surface normal crossed with the tangent), and sharp
// corners / open ends get a triangle fan of radius halfWidth, so the union is
// exactly the round-joined stroke. Width is in world units, so it scales with
// zoom like the geometry it outlines.
import { BufferGeometry, BufferAttribute, StreamDrawUsage } from 'three'
import { surfaceNormal } from './math'

const FAN_SEGMENTS = 12

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const norm = v => {
  const len = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / len, v[1] / len, v[2] / len]
}

// Topology is fixed per object (sample count, closed/open, fan positions), so
// the index buffer is built once and only positions change on update.
export const createRibbonGeometry = ({ samples, closed, fans }) => {
  const vertexCount = 4 * samples + fans.length * (FAN_SEGMENTS + 1)
  const index = []
  const quad = (a, b, c, d) => index.push(a, b, c, c, b, d)

  // fillRibbon() writes each segment's four vertices contiguously (start
  // pair then end pair at 4i..4i+3), so the band quad is those four.
  for (let i = 0; i < samples - (closed ? 0 : 1); i++) {
    const at = 4 * i
    quad(at, at + 1, at + 2, at + 3)
  }
  fans.forEach((_, f) => {
    const centre = 4 * samples + f * (FAN_SEGMENTS + 1)
    for (let k = 0; k < FAN_SEGMENTS; k++) {
      index.push(centre, centre + 1 + k, centre + 1 + ((k + 1) % FAN_SEGMENTS))
    }
  })

  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array(3 * vertexCount), 3).setUsage(
      StreamDrawUsage
    )
  )
  geometry.setIndex(index)
  geometry.setDrawRange(0, index.length)
  return geometry
}

// Rewrite the ribbon positions for `points` (length === samples). `closed`
// loops the band; open polylines keep their ends. Corners and open ends get
// the fans at `fanIndices`, which round the joins at any width.
export const fillRibbon = (
  geometry,
  points,
  { halfWidth, closed, fanIndices }
) => {
  const positions = geometry.attributes.position.array
  const count = points.length
  const tangentAt = i => {
    const prev = points[(i - 1 + count) % count]
    const next = points[(i + 1) % count]
    if (!closed && i === 0) {
      return norm(sub(points[1], points[0]))
    }
    if (!closed && i === count - 1) {
      return norm(sub(points[count - 1], points[count - 2]))
    }
    return norm(sub(next, prev))
  }

  let at = 0
  const put = v => {
    positions[at++] = v[0]
    positions[at++] = v[1]
    positions[at++] = v[2]
  }

  // One side vector per sample, from the central-difference tangent: the
  // strip shares identical vertices across joints, and the fans at the
  // corners round the bends.
  const sides = points.map((_, i) =>
    norm(cross(tangentAt(i), surfaceNormal(points[i])))
  )

  for (let i = 0; i < count - (closed ? 0 : 1); i++) {
    const j = (i + 1) % count
    const sideStart = sides[i]
    const sideEnd = sides[j]
    put([
      points[i][0] + sideStart[0] * halfWidth,
      points[i][1] + sideStart[1] * halfWidth,
      points[i][2] + sideStart[2] * halfWidth,
    ])
    put([
      points[i][0] - sideStart[0] * halfWidth,
      points[i][1] - sideStart[1] * halfWidth,
      points[i][2] - sideStart[2] * halfWidth,
    ])
    put([
      points[j][0] + sideEnd[0] * halfWidth,
      points[j][1] + sideEnd[1] * halfWidth,
      points[j][2] + sideEnd[2] * halfWidth,
    ])
    put([
      points[j][0] - sideEnd[0] * halfWidth,
      points[j][1] - sideEnd[1] * halfWidth,
      points[j][2] - sideEnd[2] * halfWidth,
    ])
  }
  // `at` counts floats, three per vertex: an open band leaves the last quad
  // slot unused, and the fans are allocated after the full band, so skip the
  // padding to keep the offsets in sync.
  at = 12 * count

  fanIndices.forEach(index => {
    const centre = points[index]
    const normal = surfaceNormal(centre)
    const tangent = tangentAt(index)
    const e1 = norm(cross(tangent, normal))
    const e2 = norm(cross(normal, e1))
    put(centre)
    for (let k = 0; k < FAN_SEGMENTS; k++) {
      const angle = (2 * Math.PI * k) / FAN_SEGMENTS
      const cos = Math.cos(angle) * halfWidth
      const sin = Math.sin(angle) * halfWidth
      put([
        centre[0] + e1[0] * cos + e2[0] * sin,
        centre[1] + e1[1] * cos + e2[1] * sin,
        centre[2] + e1[2] * cos + e2[2] * sin,
      ])
    }
  })

  geometry.attributes.position.needsUpdate = true
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
}
