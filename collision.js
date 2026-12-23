// Overlap prevention for boxes.
//
// Two boxes overlap when their chart-space outlines intersect. Chart space
// (chartOf/xy) is the diagram's native 2D plane, so the test is
// view-independent, and the shared point-in-polygon covers the concave
// outlines (folder, note) too.
//
// The chart test is gated by ambient bounding spheres (max distance from the
// centre to an outline point): overlapping outlines always intersect their
// bounding spheres (triangle inequality), so the gate is sound — and it
// rejects the chart fold at k > 0, where the force layout carries boxes
// across the equator and chartOf() maps opposite hemispheres onto the same
// chart positions while they are far apart on the surface.
//
// Two behaviours share the predicate: resolveOverlaps() slides overlaps apart
// with an animated relaxation pass after a drop / resize / add, and the force
// layout adds a size-aware collision push (see force.js) so its equilibrium
// never overlaps.
import { boxes } from './objects'
import { chartOf, surfacePoint, curvatureMove } from './math'
import { pointInPolygon } from './shapes'
import { updateBox } from './box'
import { render } from './render'
// Circular (force.js imports the predicates above); isPinned/isForceRunning/wake
// are only reached at call time, once both modules are fully evaluated.
import { isPinned, isForceRunning, wake } from './force'

// Chart-space outline of a box.
export const chartPoly = box => box.points.map(point => chartOf(point))

const cross = (o, a, b) =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

// Proper segment crossing; endpoint touches do not count, so boxes that only
// kiss are not overlapping.
const segsCross = (a1, a2, b1, b2) => {
  const d1 = cross(b1, b2, a1)
  const d2 = cross(b1, b2, a2)
  const d3 = cross(a1, a2, b1)
  const d4 = cross(a1, a2, b2)
  return (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  )
}

// Do two chart-space polygons overlap? Either a vertex of one lies inside the
// other, or an edge pair crosses.
export const polygonsOverlap = (pa, pb) => {
  for (const v of pa) {
    if (pointInPolygon(v, pb)) {
      return true
    }
  }
  for (const v of pb) {
    if (pointInPolygon(v, pa)) {
      return true
    }
  }
  for (let i = 0; i < pa.length; i++) {
    const a1 = pa[i]
    const a2 = pa[(i + 1) % pa.length]
    for (let j = 0; j < pb.length; j++) {
      if (segsCross(a1, a2, pb[j], pb[(j + 1) % pb.length])) {
        return true
      }
    }
  }
  return false
}

// Convex hull of a chart-space polygon (Andrew's monotone chain), returned in
// counter-clockwise order. The SAT overlap-depth test below needs a convex
// outline; the concave shapes (note, folder, tab) are hull-ed first so their
// notches do not produce phantom separating axes. For an already-convex
// polygon the hull is the polygon itself (minus collinear runs).
const convexHull = poly => {
  const pts = [...poly].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const n = pts.length
  if (n < 3) {
    return pts
  }
  const turn = (o, a, b) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower = []
  for (const p of pts) {
    while (
      lower.length >= 2 &&
      turn(lower[lower.length - 2], lower[lower.length - 1], p) <= 0
    ) {
      lower.pop()
    }
    lower.push(p)
  }
  const upper = []
  for (let i = n - 1; i >= 0; i--) {
    const p = pts[i]
    while (
      upper.length >= 2 &&
      turn(upper[upper.length - 2], upper[upper.length - 1], p) <= 0
    ) {
      upper.pop()
    }
    upper.push(p)
  }
  // Drop the duplicated end points of the two chains.
  lower.pop()
  upper.pop()
  return lower.concat(upper)
}

// Minimum translation distance between two chart-space polygons: the smallest
// overlap depth over every edge-normal axis (separating-axis theorem), i.e. how
// far the least-penetrating axis would have to slide them apart. Unlike a
// 1D projection along the line of centres, this eases smoothly to zero exactly
// at contact, so a collision push built on it fades out instead of snapping
// between 0 and its cap (which made overlapping boxes chatter). Returns 0 when
// some axis separates the polygons (no overlap).
export const overlapDepth = (pa, pb) => {
  const hullA = convexHull(pa)
  const hullB = convexHull(pb)
  let minDepth = Infinity
  for (const hull of [hullA, hullB]) {
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i]
      const b = hull[(i + 1) % hull.length]
      // Normal of the edge (perpendicular to it).
      let ax = -(b[1] - a[1])
      let ay = b[0] - a[0]
      const len = Math.hypot(ax, ay)
      if (len < 1e-12) {
        continue
      }
      ax /= len
      ay /= len
      let minA = Infinity
      let maxA = -Infinity
      for (const p of hullA) {
        const d = p[0] * ax + p[1] * ay
        if (d < minA) minA = d
        if (d > maxA) maxA = d
      }
      let minB = Infinity
      let maxB = -Infinity
      for (const p of hullB) {
        const d = p[0] * ax + p[1] * ay
        if (d < minB) minB = d
        if (d > maxB) maxB = d
      }
      // A gap on this axis means the polygons are separated: no overlap.
      if (maxA < minB || maxB < minA) {
        return 0
      }
      const depth = Math.min(maxA, maxB) - Math.max(minA, minB)
      if (depth < minDepth) {
        minDepth = depth
      }
    }
  }
  return minDepth
}

// Ambient bounding sphere: centre plus the max distance from it to an outline
// point. See the header for why this gates the chart test.
export const bounds = box => {
  let r = 0
  for (const p of box.points) {
    r = Math.max(
      r,
      Math.hypot(
        p[0] - box.center[0],
        p[1] - box.center[1],
        p[2] - box.center[2]
      )
    )
  }
  return { c: box.center, r }
}

// Do two boxes overlap? Bounding spheres first (cheap, and rejects the chart
// fold), then the chart-space polygon test.
export const boxesOverlap = (pa, pb, ba, bb) => {
  const dx = bb.c[0] - ba.c[0]
  const dy = bb.c[1] - ba.c[1]
  const dz = bb.c[2] - ba.c[2]
  if (Math.hypot(dx, dy, dz) > ba.r + bb.r) {
    return false
  }
  return polygonsOverlap(pa, pb)
}

// One relaxation pass: push every overlapping pair apart along the ambient
// centre line, projected back onto the surface and carried rigidly. Returns
// whether any box moved. Pinned boxes (being dragged or handle-resized) hold
// still and their partner slides the full step, so the pass never fights the
// pointer. The caller owns the undo step (record() before calling).
const STEP = 0.03
// Safety net: a deep pile converges in a handful of passes; stop after this
// many frames even if something still overlaps.
const MAX_FRAMES = 120

const resolvePass = () => {
  const polys = boxes.map(chartPoly)
  const boundsList = boxes.map(bounds)
  let dirty = false
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (!boxesOverlap(polys[i], polys[j], boundsList[i], boundsList[j])) {
        continue
      }
      // Each box slides a step away from the other; surfacePoint projects the
      // pushed centre back onto the quadric and curvatureMove carries the
      // outline rigidly with it.
      const away = (box, other) => {
        if (isPinned(box)) {
          return false
        }
        const dx = box.center[0] - other.center[0]
        const dy = box.center[1] - other.center[1]
        const dz = box.center[2] - other.center[2]
        const len = Math.hypot(dx, dy, dz)
        const ux = len < 1e-9 ? 1 : dx / len
        const uy = len < 1e-9 ? 0 : dy / len
        const uz = len < 1e-9 ? 0 : dz / len
        const from = box.center
        const to = surfacePoint([
          box.center[0] + ux * STEP,
          box.center[1] + uy * STEP,
          box.center[2] + uz * STEP,
        ])
        box.points = box.points.map(point =>
          curvatureMove([...point], from, to)
        )
        box.center = to
        updateBox(box)
        return true
      }
      // Both boxes slide (no short-circuit: each `away` must run).
      const mi = away(boxes[i], boxes[j])
      const mj = away(boxes[j], boxes[i])
      if (mi || mj) {
        dirty = true
      }
    }
  }
  return dirty
}

let resolving = false
let resolveElapsed = 0

const resolveLoop = () => {
  const dirty = resolvePass()
  resolveElapsed++
  if (dirty) {
    render()
  }
  if (!dirty || resolveElapsed > MAX_FRAMES) {
    resolving = false
    return
  }
  requestAnimationFrame(resolveLoop)
}

// Spread any overlaps, animated: the first pass runs synchronously (so the
// caller's render never shows a frame of unresolved overlap) and the rest
// slide apart over the following frames, like the force layout. A run already
// in flight picks up new overlaps on its next pass; while the force layout
// runs its own collision push already animates the separation, so this stays
// out of the way.
export const resolveOverlaps = () => {
  // A diagram edit (add / drop / resize / paste) may have parked the persistent
  // force at rest; wake it so the layout re-settles around the change and its
  // collision push keeps this animation out of the way, as below.
  wake()
  if (resolving || isForceRunning()) {
    return
  }
  if (!resolvePass()) {
    return
  }
  render()
  resolving = true
  resolveElapsed = 0
  requestAnimationFrame(resolveLoop)
}
