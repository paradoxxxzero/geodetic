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
// Two behaviours share the predicate: resolveOverlaps() spreads overlaps with
// a relaxation pass after a drop / resize / add, and the force layout adds a
// size-aware collision push (see force.js) so its equilibrium never overlaps.
import { boxes } from './objects'
import { chartOf, surfacePoint, curvatureMove } from './math'
import { pointInPolygon } from './shapes'
import { updateBox } from './box'
import { render } from './render'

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

// Relaxation pass: push every overlapping pair apart along the ambient centre
// line, projected back onto the surface and carried rigidly, until nothing
// overlaps. The caller owns the undo step (record() before calling).
const STEP = 0.06
const MAX_PASSES = 80

export const resolveOverlaps = () => {
  let polys = boxes.map(chartPoly)
  let boundsList = boxes.map(bounds)
  let moved = false
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let dirty = false
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        if (!boxesOverlap(polys[i], polys[j], boundsList[i], boundsList[j])) {
          continue
        }
        dirty = true
        moved = true
        // Each box slides half a step away from the other; surfacePoint
        // projects the pushed centre back onto the quadric and curvatureMove
        // carries the outline rigidly with it.
        const away = (box, other) => {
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
        }
        away(boxes[i], boxes[j])
        away(boxes[j], boxes[i])
      }
    }
    if (!dirty) {
      break
    }
    polys = boxes.map(chartPoly)
    boundsList = boxes.map(bounds)
  }
  if (moved) {
    render()
  }
}
