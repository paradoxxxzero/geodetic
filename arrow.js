// Arrowhead styles and the geometry/placement maths for link ends.
//
// Each link end (tail = boxes[0], head = boxes[1]) carries an independent
// arrowhead style. The head is a flat shape built in a local frame at the tip
// (+x points into the box, +y is the in-surface perpendicular) and placed on
// the surface tangent plane, so it reads as a crisp 2D glyph on the curved
// sheet. The tip sits just outside the target box: walking the link geodesic
// back from the box centre, the distance to the box boundary is found by
// intersecting a ray with the box's projected quadrilateral, which is what
// keeps the arrowhead from being painted over by the box it points at.
import { BufferGeometry, BufferAttribute } from 'three'
import { cross, dot, surfaceNormal, curve } from './math'

export const ARROW_STYLES = [
  { value: 'none', label: 'None' },
  { value: 'arrow', label: 'Arrow' },
  { value: 'open', label: 'Open arrow' },
  { value: 'diamond', label: 'Diamond' },
  { value: 'dot', label: 'Dot' },
  { value: 'box', label: 'Box' },
]

export const arrowStyle = value =>
  ARROW_STYLES.some(style => style.value === value) ? value : 'none'

// --- unit geometries (tip at origin, +x = pointing direction) --------------

const quad = (positions, indices) => {
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array(positions), 3)
  )
  geometry.setIndex(indices)
  return geometry
}

// A thick stroke along one 2D segment, used for the open (outline) head.
const stroke = (out, indices, ax, ay, bx, by, thickness) => {
  const dx = bx - ax
  const dy = by - ay
  const len = Math.hypot(dx, dy) || 1
  const nx = (-dy / len) * (thickness / 2)
  const ny = (dx / len) * (thickness / 2)
  const base = out.length / 3
  out.push(ax + nx, ay + ny, 0, ax - nx, ay - ny, 0)
  out.push(bx + nx, by + ny, 0, bx - nx, by - ny, 0)
  indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
}

const buildGeometry = style => {
  if (style === 'arrow') {
    return quad([0, 0, 0, -1, 0.5, 0, -1, -0.5, 0], [0, 1, 2])
  }
  if (style === 'diamond') {
    return quad(
      [0, 0, 0, -0.5, 0.5, 0, -1, 0, 0, -0.5, -0.5, 0],
      [0, 1, 2, 0, 2, 3]
    )
  }
  if (style === 'box') {
    return quad(
      [-1, -0.5, 0, -1, 0.5, 0, 0, 0.5, 0, 0, -0.5, 0],
      [0, 1, 2, 0, 2, 3]
    )
  }
  if (style === 'dot') {
    const positions = [-0.5, 0, 0]
    const indices = []
    const segments = 14
    for (let i = 0; i <= segments; i++) {
      const angle = (i / segments) * Math.PI * 2
      positions.push(-0.5 + Math.cos(angle) * 0.5, Math.sin(angle) * 0.5, 0)
    }
    for (let i = 1; i <= segments; i++) {
      indices.push(0, i, i + 1)
    }
    return quad(positions, indices)
  }
  if (style === 'open') {
    const positions = []
    const indices = []
    const t = 0.16
    stroke(positions, indices, 0, 0, -1, 0.5, t)
    stroke(positions, indices, 0, 0, -1, -0.5, t)
    return quad(positions, indices)
  }
  return null
}

const geometryCache = new Map()
export const arrowGeometry = style => {
  if (!geometryCache.has(style)) {
    geometryCache.set(style, buildGeometry(style))
  }
  return geometryCache.get(style)
}

// Arrowhead size tracks the stroke width so heads stay proportional to the
// lines they cap, with a floor so thin links still get a visible head.
export const arrowScale = (style, lineWidth) => {
  const length = Math.max(0.06, lineWidth * 7)
  const width = Math.max(0.045, lineWidth * 5)
  if (style === 'dot' || style === 'box') {
    return [length, length, 1]
  }
  return [length, width, 1]
}

// --- placement -------------------------------------------------------------

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const norm = v => {
  const len = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / len, v[1] / len, v[2] / len]
}

// Point in a convex polygon: every edge cross-product shares one sign.
const pointInConvex = (quad, px, py) => {
  let positive = false
  let negative = false
  for (let i = 0; i < quad.length; i++) {
    const [ax, ay] = quad[i]
    const [bx, by] = quad[(i + 1) % quad.length]
    const c = (bx - ax) * (py - ay) - (by - ay) * (px - ax)
    if (c > 1e-12) {
      positive = true
    } else if (c < -1e-12) {
      negative = true
    }
    if (positive && negative) {
      return false
    }
  }
  return true
}

// The box border is a geodesic quadrilateral: its edges are arcs, not the
// straight chords between corners, and they bow either way depending on where
// the box sits. Testing containment against the corner quad alone therefore
// misreports the exit in one direction or the other (the head floats off the
// border, or sinks into it). Sample the four geodesic edges instead so the
// polygon hugs the real border.
const EDGE_SEGMENTS = 8
const boundaryPolygon = box => {
  const pts = box.points
  // Dense shape outlines (ellipse, circle, …) already hug the border; only
  // the four-corner box needs its edges resampled as geodesics.
  if (pts.length > 12) {
    return pts
  }
  const poly = []
  for (let e = 0; e < pts.length; e++) {
    const edge = curve(pts[e], pts[(e + 1) % pts.length], 1 / EDGE_SEGMENTS)
    // The last sample is the next edge's first corner; drop the duplicate.
    for (let i = 0; i < edge.length - 1; i++) {
      poly.push(edge[i])
    }
  }
  return poly
}

// Where an arrowhead at `box`'s end of `geodesic` should sit. `fromStart`
// picks the boxes[0] end (tail); otherwise the boxes[1] end (head). Returns
// the tip, the pointing direction (into the box) and the in-surface
// perpendicular, or null when the geodesic never leaves the box.
//
// The box is a curved geodesic quadrilateral, so no single flat projection is
// faithful: the surface tangent plane at the centre is badly tilted relative
// to a box that sits away from the origin, collapsing distances. We instead
// project onto the box's own best-fit plane (Newell normal through its
// corners), walk the geodesic outward testing containment, and binary-search
// the exact exit so the tip clears the border by `gap`.
export const arrowPlacement = (geodesic, box, fromStart, gap) => {
  const center = box.center
  const pts = box.points
  // Newell's method: best-fit plane normal through the (possibly non-planar)
  // corners, so the projection aligns with the box rather than the surface.
  let nx = 0
  let ny = 0
  let nz = 0
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1, z1] = pts[i]
    const [x2, y2, z2] = pts[(i + 1) % pts.length]
    nx += (y1 - y2) * (z1 + z2)
    ny += (z1 - z2) * (x1 + x2)
    nz += (x1 - x2) * (y1 + y2)
  }
  const normal = norm([nx, ny, nz])
  const ref = Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]
  const u = norm(cross(normal, ref))
  const v = cross(normal, u)
  const project = point => [
    dot(sub(point, center), u),
    dot(sub(point, center), v),
  ]
  const quad = boundaryPolygon(box).map(project)

  const lastIndex = geodesic.length - 1
  const endIndex = fromStart ? 0 : lastIndex
  const sign = fromStart ? 1 : -1

  const inside = index => {
    const [px, py] = project(geodesic[index])
    return pointInConvex(quad, px, py)
  }

  // Arc length from the box end to a geodesic index.
  const arcTo = index => {
    let arc = 0
    const lo = Math.min(endIndex, index)
    const hi = Math.max(endIndex, index)
    for (let i = lo; i < hi; i++) {
      arc += Math.hypot(...sub(geodesic[i + 1], geodesic[i]))
    }
    return arc
  }

  // Point on the geodesic at `target` arc-length from the box end.
  const pointAtArc = target => {
    let arc = 0
    for (let i = endIndex; ; i += sign) {
      const next = i + sign
      if (next < 0 || next > lastIndex) {
        return geodesic[i]
      }
      const segment = Math.hypot(...sub(geodesic[next], geodesic[i]))
      if (arc + segment >= target) {
        const frac = (target - arc) / (segment || 1)
        return geodesic[i].map(
          (component, axis) =>
            component + (geodesic[next][axis] - component) * frac
        )
      }
      arc += segment
    }
  }

  // Walk outward until the geodesic leaves the box.
  let exitIndex = -1
  for (let i = endIndex + sign; ; i += sign) {
    if (i < 0 || i > lastIndex) {
      break
    }
    if (!inside(i)) {
      exitIndex = i
      break
    }
  }
  if (exitIndex === -1) {
    return null
  }

  // Binary-search the crossing between the last inside and first outside
  // sample, then step `gap` further out for the tip.
  let lo = arcTo(exitIndex - sign)
  let hi = arcTo(exitIndex)
  for (let iter = 0; iter < 16; iter++) {
    const mid = (lo + hi) / 2
    const [px, py] = project(pointAtArc(mid))
    if (pointInConvex(quad, px, py)) {
      lo = mid
    } else {
      hi = mid
    }
  }
  const tip = pointAtArc((lo + hi) / 2 + gap)

  const outward = norm(sub(geodesic[exitIndex], geodesic[exitIndex - sign]))
  const pointing = norm([-outward[0], -outward[1], -outward[2]])
  const tipNormal = surfaceNormal(tip)
  const perp = norm(cross(tipNormal, pointing))
  return { tip, pointing, perp }
}
