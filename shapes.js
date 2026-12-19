// Graphviz-style box shapes.
//
// A shape is a closed loop of points in local chart space, normalised to the
// [-1, 1]² square (x right, y up). `outlinePoints()` maps the loop onto the
// quadric exactly like the rectangular corners do (same flip and
// curvatureTranslate), so every shape sits on the curved surface at any size
// and curvature. The face is tessellated with ear clipping in local space and
// the border is a closed ribbon over the mapped loop, with fans at the sharp
// corners so joins stay round at any stroke width.
import { curvature, xy, curvatureTranslate } from './math'

export const BOX_SHAPES = [
  { value: 'box', label: 'Box' },
  { value: 'ellipse', label: 'Ellipse' },
  { value: 'circle', label: 'Circle' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'diamond', label: 'Diamond' },
  { value: 'hexagon', label: 'Hexagon' },
  { value: 'note', label: 'Note' },
  { value: 'folder', label: 'Folder' },
  { value: 'tab', label: 'Tab' },
  { value: 'point', label: 'Point' },
]

export const boxShape = value =>
  BOX_SHAPES.some(shape => shape.value === value) ? value : 'box'

// Graphviz node shape names mapped onto the supported set; anything unknown
// (records, composites, …) falls back to a plain box.
export const DOT_SHAPE_FROM = {
  box: 'box',
  rectangle: 'box',
  plaintext: 'box',
  plain: 'box',
  ellipse: 'ellipse',
  oval: 'ellipse',
  circle: 'circle',
  triangle: 'triangle',
  diamond: 'diamond',
  hexagon: 'hexagon',
  note: 'note',
  folder: 'folder',
  tab: 'tab',
  point: 'point',
}

const ring = (count, rx = 1, ry = 1) =>
  Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2
    return [Math.cos(angle) * rx, Math.sin(angle) * ry]
  })

// Closed loop in local chart space, no duplicated first point.
export const shapeOutline = shape => {
  switch (shape) {
    case 'ellipse':
      return ring(48)
    case 'circle':
      return ring(48)
    case 'triangle':
      return [
        [0, 1],
        [1, -1],
        [-1, -1],
      ]
    case 'diamond':
      return [
        [0, 1],
        [1, 0],
        [0, -1],
        [-1, 0],
      ]
    case 'hexagon':
      return ring(6)
    case 'note':
      return [
        [1, 0.6],
        [0.6, 1],
        [-1, 1],
        [-1, -1],
        [1, -1],
      ]
    case 'folder':
      return [
        [-1, 1],
        [-0.2, 1],
        [0, 0.75],
        [1, 0.75],
        [1, -1],
        [-1, -1],
      ]
    case 'tab':
      return [
        [-0.8, 1],
        [1, 1],
        [1, -1],
        [-1, -1],
        [-1, 0.8],
      ]
    case 'point':
      return ring(16)
    default:
      return [
        [1, 1],
        [1, -1],
        [-1, -1],
        [-1, 1],
      ]
  }
}

// Surface points of the shape loop, mirroring getPoints(): the spherical view
// mirrors x/y, and each local point goes through xy() + curvatureTranslate so
// the outline hugs the quadric. `outline` may be a precomputed loop (see
// shapeTessellation) so boxes sharing a shape do not rebuild it.
export const outlinePoints = (
  shape,
  center,
  width,
  height,
  outline = shapeOutline(shape)
) => {
  const flip = curvature > 0 ? -1 : 1
  const radius = shape === 'circle' ? Math.max(width, height) / 2 : 0
  return outline.map(([x, y]) => {
    const rx = radius || width / 2
    const ry = radius || height / 2
    return curvatureTranslate(xy([flip * x * rx, flip * y * ry]), center)
  })
}

// Indices of the outline vertices whose turn is sharp enough to need a ribbon
// fan; smooth curves (ellipse, circle, point) get none.
export const cornerFans = outline => {
  const fans = []
  const n = outline.length
  for (let i = 0; i < n; i++) {
    const [px, py] = outline[(i - 1 + n) % n]
    const [cx, cy] = outline[i]
    const [nx, ny] = outline[(i + 1) % n]
    const ax = cx - px
    const ay = cy - py
    const bx = nx - cx
    const by = ny - cy
    // The turn angle is scale-invariant, so the segment lengths cancel.
    const turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by))
    if (turn > 0.35) {
      fans.push(i)
    }
  }
  return fans
}

// Ear-clipping triangulation of the local loop; returns triangle vertex
// indices into the outline. Handles the concave shapes (folder, tab).
export const earClip = outline => {
  const n = outline.length
  let area = 0
  for (let i = 0; i < n; i++) {
    const [x1, y1] = outline[i]
    const [x2, y2] = outline[(i + 1) % n]
    area += x1 * y2 - x2 * y1
  }
  const sign = area < 0 ? -1 : 1
  const cross = (o, a, b) =>
    sign * ((a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]))
  const remaining = outline.map((_, i) => i)
  const tris = []
  let guard = n * n
  while (remaining.length > 3 && guard-- > 0) {
    let clipped = false
    for (let i = 0; i < remaining.length; i++) {
      const prev = remaining[(i - 1 + remaining.length) % remaining.length]
      const cur = remaining[i]
      const next = remaining[(i + 1) % remaining.length]
      const a = outline[prev]
      const b = outline[cur]
      const c = outline[next]
      if (cross(a, b, c) <= 0) {
        continue
      }
      let inside = false
      for (const j of remaining) {
        if (j === prev || j === cur || j === next) {
          continue
        }
        const p = outline[j]
        if (cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0) {
          inside = true
          break
        }
      }
      if (inside) {
        continue
      }
      tris.push(prev, cur, next)
      remaining.splice(i, 1)
      clipped = true
      break
    }
    if (!clipped) {
      break
    }
  }
  if (remaining.length === 3) {
    tris.push(remaining[0], remaining[1], remaining[2])
  }
  return tris
}

// Subdivide the outline loop by recursively halving each edge until it is no
// longer than `target` (local units). The polar face tessellation (see
// polarTessellation) uses this loop as its outermost ring, and the border
// ribbon is built over the same loop, so stroke and face share one silhouette.
// `cornerAt[i]` is the index of outline vertex i in the result, for placing
// the corner fans.
const halveEdge = (a, b, target, out) => {
  if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= target) {
    out.push(a)
    return
  }
  const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  halveEdge(a, m, target, out)
  halveEdge(m, b, target, out)
}
export const subdivideOutline = (outline, target) => {
  const verts = []
  const cornerAt = []
  const n = outline.length
  for (let i = 0; i < n; i++) {
    cornerAt.push(verts.length)
    halveEdge(outline[i], outline[(i + 1) % n], target, verts)
  }
  return { verts, cornerAt }
}

// Polar face tessellation over the subdivided outline. Every shipped outline
// is star-shaped about its vertex centroid (the concave folder/tab notches
// included), so each boundary point joins to the centre by a ray that stays
// inside. Rings at scales j / rings interpolate along those rays; the quads
// between consecutive rings tile the face, and the outermost ring is exactly
// the subdivided outline the border ribbon runs over.
//
// A polar grid replaces refining the ear-clip fan for two reasons. Ear
// clipping ring-shaped outlines fans from a single vertex, and refining those
// long diagonals per triangle — splitting a triangle when ANY of its edges is
// long, while its neighbour sharing the edge may not split — leaves
// T-junctions: the extra midpoint sits off the neighbour's chord once the
// face is mapped onto the quadric, opening the thin cracks seen on circles
// and ellipses. The polar grid is watertight by construction (every edge is
// shared by the two quads around it) and stays small: radial edges are
// |B - centre| / rings and tangential edges shrink with the ring scale, so
// nothing is refined past the target.
export const polarTessellation = (outline, border, target) => {
  const loop = border.verts
  const n = loop.length
  let cx = 0
  let cy = 0
  for (const [x, y] of outline) {
    cx += x
    cy += y
  }
  cx /= outline.length
  cy /= outline.length
  let maxR = 0
  for (const [x, y] of loop) {
    maxR = Math.max(maxR, Math.hypot(x - cx, y - cy))
  }
  const rings = Math.max(1, Math.ceil(maxR / target))
  const verts = [[cx, cy]]
  for (let j = 1; j <= rings; j++) {
    const s = j / rings
    for (const [x, y] of loop) {
      verts.push([cx + s * (x - cx), cy + s * (y - cy)])
    }
  }
  const ringAt = (j, i) => 1 + (j - 1) * n + (((i % n) + n) % n)
  const tris = []
  // Innermost band fans from the centre; outer bands are quads split in two.
  for (let i = 0; i < n; i++) {
    tris.push(0, ringAt(1, i), ringAt(1, i + 1))
  }
  for (let j = 1; j < rings; j++) {
    for (let i = 0; i < n; i++) {
      const a = ringAt(j, i)
      const b = ringAt(j, i + 1)
      const c = ringAt(j + 1, i + 1)
      const d = ringAt(j + 1, i)
      tris.push(a, c, b, a, d, c)
    }
  }
  return { verts, tris }
}

// Ray-casting point-in-polygon test. Works for any simple polygon, convex or
// concave (the folder/tab notches included); arrow.js reuses it to test the
// link geodesic against a box's rendered border loop.
export const pointInPolygon = ([x, y], outline) => {
  let inside = false
  const n = outline.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi] = outline[i]
    const [xj, yj] = outline[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside
    }
  }
  return inside
}

// The centred square [-p, p]² fits the outline when its four edges stay inside.
// Sampling the edges (not just the corners) keeps the concave shapes (folder,
// tab) honest: their notch can cut a centred square the corners would miss.
const squareFits = (p, cx, cy, outline) => {
  const steps = 4
  for (let i = 0; i <= steps; i++) {
    const t = -p + (2 * p * i) / steps
    if (
      !pointInPolygon([cx + t, cy + p], outline) ||
      !pointInPolygon([cx + t, cy - p], outline) ||
      !pointInPolygon([cx + p, cy + t], outline) ||
      !pointInPolygon([cx - p, cy + t], outline)
    ) {
      return false
    }
  }
  return true
}

// The largest square that fits the outline, allowed to slide vertically (it
// stays horizontally centred). Mapping the text texture onto this square (see
// shapeUVs) is what keeps the label entirely inside tapering shapes: the
// bounding box would let a wide label hang over a triangle's or diamond's
// sloped sides. Sliding matters because an upward triangle is widest at its
// base — a square pinned to the bounding-box centre is smaller than one that
// sits lower, so the label would be smaller than it needs to be.
const inscribedSquare = outline => {
  let best = { p: 0, cy: 0 }
  for (let cy = -0.9; cy <= 0.901; cy += 0.1) {
    let lo = 0
    let hi = 1
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2
      if (squareFits(mid, 0, cy, outline)) {
        lo = mid
      } else {
        hi = mid
      }
    }
    if (lo > best.p) {
      best = { p: lo, cy }
    }
  }
  return best
}

// UVs for the face: the largest inscribed square maps onto the full text
// texture. The square is axis-aligned and its world aspect equals the
// texture's (the box is sized from the texture), so the label stays centred,
// undistorted, and — because the square is inside the outline — the whole
// label is visible in every shape. Outline vertices outside the square sample
// the texture's clamped margin, which is the face colour.
export const shapeUVs = (outline, { p, cy }) =>
  outline.flatMap(([x, y]) => [(x + p) / (2 * p), (y - cy + p) / (2 * p)])

// A circle is drawn with a uniform radius (outlinePoints scales both axes by
// max(width, height) / 2), so a local rectangle maps to the world with the
// same aspect. Mapping the texture onto a square would therefore stretch the
// label; instead inscribe a rectangle of the texture's aspect, which fits the
// unit circle with its corners on the rim and keeps the label undistorted.
export const circleFaceUVs = (outline, aspect) => {
  const a = aspect / Math.hypot(aspect, 1)
  const b = 1 / Math.hypot(aspect, 1)
  return outline.flatMap(([x, y]) => [(x + a) / (2 * a), (y + b) / (2 * b)])
}

// The local-space tessellation — outline, corner fans, ear-clipped triangles
// and UVs — is a pure function of the shape name, so every box with the same
// shape can share one copy. earClip() is O(n²); without this cache a large
// diagram re-triangulates its shapes once per box on every rebuild.
const tessellationCache = new Map()
export const shapeTessellation = shape => {
  let cached = tessellationCache.get(shape)
  if (!cached) {
    const outline = shapeOutline(shape)
    const square = inscribedSquare(outline)
    cached = {
      outline,
      fans: cornerFans(outline),
      tris: earClip(outline),
      square,
      uvs: shapeUVs(outline, square),
    }
    tessellationCache.set(shape, cached)
  }
  return cached
}
