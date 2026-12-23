// Curvature k is a continuous real parameter:
//   k < 0 : hyperbolic  (k = -1 is the original hyperboloid)
//   k = 0 : Euclidean   (plane z = 1)
//   k > 0 : spherical   (k = 1 is the original sphere)
//
// The projective model is the quadric
//     k (x² + y²) + z² = 1
// with the polar form
//     ⟨a, b⟩ = k (a.x·b.x + a.y·b.y) + a.z·b.z
// which equals 1 on the surface. For k ≠ 0, dividing coordinates by √|k|
// gives the usual unit hyperboloid (k < 0) or unit sphere (k > 0), so all
// the ±1 algorithms below can be reused on normalized points.

export let curvature = location.search.includes('spheric')
  ? 1
  : location.search.includes('euclidean')
    ? 0
    : -1

export const setCurvature = c => {
  curvature = Math.max(-5, Math.min(5, c))
}

export const dot = ([xa, ya, za], [xb, yb, zb], c = curvature) =>
  c * (xa * xb + ya * yb) + za * zb

export const cross = ([x1, y1, z1], [x2, y2, z2]) => [
  y1 * z2 - y2 * z1,
  z1 * x2 - z2 * x1,
  x1 * y2 - x2 * y1,
]

const clamp = (v, min, max) => Math.min(max, Math.max(min, v))
// x²+y² is scaled by |k| to reach the unit hyperboloid/sphere; z is unchanged.
const scaleFor = c => (c === 0 ? 1 : Math.sqrt(Math.abs(c)))
const toUnit = (point, c) => {
  const s = scaleFor(c)
  return [point[0] * s, point[1] * s, point[2]]
}
const fromUnit = (point, c) => {
  const s = scaleFor(c)
  return [point[0] / s, point[1] / s, point[2]]
}

// Half-width of the square chart domain the backdrop is sampled over.
// xy() keeps z real only inside a disk of radius 1/√c (for 0 < c ≤ 1) or 1
// (for c > 1, where xy rescales x/y by √c). Sampling a square that CONTAINS
// that disk makes the surface cover the whole hemisphere; xy() folds the
// square's corners onto the boundary, so nothing leaves the surface. For c ≤ 0
// the sheet is unbounded, so the extent only needs to be large enough to fill
// the camera's view while keeping the hyperboloid within a sane depth range.
export const chartExtent = c => {
  if (c === 0) {
    return 50
  }
  if (c < 0) {
    return Math.min(50, 30 / Math.sqrt(-c))
  }
  const radius = c <= 1 ? 1 / Math.sqrt(c) : 1
  return Math.min(50, radius)
}

// Apparent-size compensation for positively curved surfaces: the sphere/disk is
// more compact than the hyperbolic bowl, so the same world width covers a
// larger fraction of the view. Shrink boxes a little as k goes positive so they
// read at a consistent size across curvatures.
export const curvatureSizeScale = c => (c > 0 ? 1 / (1 + 0.5 * c) : 1)

export const curveCount = step => Math.max(2, Math.round(1 / step) + 1)

const sample = (count, at) => {
  const points = new Array(count)
  for (let i = 0; i < count; i++) {
    points[i] = at(i / (count - 1))
  }
  return points
}

const orthogonal = ([x, y, z]) => {
  const axis = Math.abs(z) < 0.9 ? [0, 0, 1] : [1, 0, 0]
  const w = cross(axis, [x, y, z])
  const n = Math.hypot(w[0], w[1], w[2])
  return n < 1e-12 ? [1, 0, 0] : [w[0] / n, w[1] / n, w[2] / n]
}

// Chart coordinates -> exact point on the surface. At k = ±1 and 0 this
// reproduces the original look; the x/y scaling keeps |k| > 1 in view.
export const xy = ([x, y]) => {
  const c = curvature
  if (c === 0) {
    return [-x, y, 1]
  }
  const s = c > 1 ? Math.sqrt(c) : 1
  let px = -x / s
  let py = y / s
  if (c > 0) {
    // The quadric c(px²+py²)+z²=1 needs c*(px²+py²) ≤ 1 for a real z.
    // Chart points outside that disk — e.g. boxes converted from a much
    // larger hyperbolic chart — are projected onto its boundary so the
    // result stays on the surface instead of turning into NaN.
    const maxR2 = 1 / c - 1e-6
    const r2 = px * px + py * py
    if (r2 > maxR2) {
      const scale = Math.sqrt(maxR2 / r2)
      px *= scale
      py *= scale
    }
  }
  return [px, py, Math.sqrt(1 - c * (px * px + py * py))]
}

// Inverse of xy() for any curvature, so switching k keeps boxes in place.
export const chartOf = (point, c = curvature) => {
  const s = c > 1 ? Math.sqrt(c) : 1
  return [-point[0] * s, point[1] * s]
}

// Chart-space position for the index-th of `count` nodes that carry no
// explicit position, laid out on a centred grid. Shared by the DOT parser
// (nodes without a `pos` attribute), the default molecule (which has no
// coordinates of its own) and restore() (saved boxes without a centre), so
// every coordinate-less diagram starts spread out instead of stacked at the
// origin — where the force layout's tangents vanish and nothing moves.
export const gridPosition = (index, count) => {
  const cols = Math.max(1, Math.ceil(Math.sqrt(count)))
  const rows = Math.max(1, Math.ceil(count / cols))
  const spacing = 2
  const col = index % cols
  const row = Math.floor(index / cols)
  return [(col - (cols - 1) / 2) * spacing, (row - (rows - 1) / 2) * spacing]
}

// An isometry taking the origin (0,0,1) to `target`, mirroring the original
// hyperbolic/elliptic translations so box orientation is preserved: reflect in
// the bisector plane, then in the plane containing both points. `c` is the
// metric of the normalised surface (-1 hyperboloid, +1 sphere).
//
// No early-out for target = origin: the reflections self-guard below (bb/nn
// vanish), but the spherical sign flip at the end is exactly the orientation
// correction a box at the pole needs (the inside-sphere view mirrors x/y, and
// flip=-1 in getPoints/outlinePoints pre-compensates for the *translated*
// case only). Skipping it left boxes at the chart origin upside down at k>0.
const translateNormalized = (v, target, c) => {
  const tp1 = [target[0], target[1], target[2] + 1]
  const tx1 = cross(target, [0, 0, 1])
  if (c < 0) {
    tx1[2] *= -1 // the z component flips sign under the Lorentzian metric
  }
  const b = cross(tp1, tx1)
  const bb = dot(b, b, c)
  if (bb !== 0) {
    const k = (2 * dot(v, b, c)) / bb
    for (let i = 0; i < 3; i++) {
      v[i] -= k * b[i]
    }
  }
  const n = [target[0], target[1], 0]
  const nn = dot(n, n, c)
  if (nn !== 0) {
    const l = (2 * dot(n, [v[0], v[1], 0], c)) / nn
    v[0] -= l * n[0]
    v[1] -= l * n[1]
  }
  if (c > 0) {
    v[0] *= -1
    v[1] *= -1
  }
  return v
}

// Inverse of translateNormalized: undo the sign flip, then the two
// reflections in reverse order (each reflection is an involution).
const translateNormalizedInverse = (v, target, c) => {
  if (c > 0) {
    v[0] *= -1
    v[1] *= -1
  }
  const n = [target[0], target[1], 0]
  const nn = dot(n, n, c)
  if (nn !== 0) {
    const l = (2 * dot(n, [v[0], v[1], 0], c)) / nn
    v[0] -= l * n[0]
    v[1] -= l * n[1]
  }
  const tp1 = [target[0], target[1], target[2] + 1]
  const tx1 = cross(target, [0, 0, 1])
  if (c < 0) {
    tx1[2] *= -1
  }
  const b = cross(tp1, tx1)
  const bb = dot(b, b, c)
  if (bb !== 0) {
    const k = (2 * dot(v, b, c)) / bb
    for (let i = 0; i < 3; i++) {
      v[i] -= k * b[i]
    }
  }
  return v
}

const parabolicTranslate = (vertex, offset) => {
  vertex[0] += offset[0]
  vertex[1] += offset[1]
  vertex[2] = 1
  return vertex
}

export const curvatureTranslate = (vertex, offset) => {
  if (curvature === 0) {
    return parabolicTranslate(vertex, offset)
  }
  const v = toUnit(vertex, curvature)
  const target = toUnit(offset, curvature)
  translateNormalized(v, target, curvature < 0 ? -1 : 1)
  const back = fromUnit(v, curvature)
  for (let i = 0; i < 3; i++) {
    vertex[i] = back[i]
  }
  return vertex
}

// Rigid motion of `vertex` that carries the surface point `from` to `to`:
// the isometry composition T_to ∘ T_from⁻¹, where T_p is the origin→p
// translation above. Unlike a Euclidean 3D translation this keeps every
// vertex on the quadric and preserves the shape of a geodesic polygon, so
// dragging a box neither deforms it nor lifts it off the surface.
export const curvatureMove = (vertex, from, to) => {
  if (curvature === 0) {
    return parabolicTranslate(vertex, [to[0] - from[0], to[1] - from[1]])
  }
  const c = curvature < 0 ? -1 : 1
  const v = toUnit(vertex, curvature)
  translateNormalizedInverse(v, toUnit(from, curvature), c)
  translateNormalized(v, toUnit(to, curvature), c)
  const back = fromUnit(v, curvature)
  for (let i = 0; i < 3; i++) {
    vertex[i] = back[i]
  }
  return vertex
}

// Rigid rotation of `vertex` about the surface point `center` by `angle`:
// conjugation of a spin around the polar axis (which fixes the origin) by the
// origin→center isometry. Like curvatureMove this keeps every vertex on the
// quadric and preserves the shape of a geodesic polygon, so rotating a box
// neither deforms it nor lifts it off the surface.
export const curvatureSpin = (vertex, center, angle) => {
  if (curvature === 0) {
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const dx = vertex[0] - center[0]
    const dy = vertex[1] - center[1]
    vertex[0] = center[0] + dx * cos - dy * sin
    vertex[1] = center[1] + dx * sin + dy * cos
    vertex[2] = 1
    return vertex
  }
  const c = curvature < 0 ? -1 : 1
  const v = toUnit(vertex, curvature)
  const uc = toUnit(center, curvature)
  translateNormalizedInverse(v, uc, c)
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const [x, y] = v
  v[0] = x * cos - y * sin
  v[1] = x * sin + y * cos
  translateNormalized(v, uc, c)
  const back = fromUnit(v, curvature)
  for (let i = 0; i < 3; i++) {
    vertex[i] = back[i]
  }
  return vertex
}

// The original empirically-tuned rotations, applied in normalized coordinates.
const hyperbolicRotate = (vertex, offset) => {
  const [xe, ye, ze] = vertex
  let [xt, yt] = offset
  xt *= -Math.tanh(1 / Math.abs(yt))

  const cxt = Math.sqrt(1 + xt * xt)
  const cyt = Math.sqrt(1 + yt * yt)
  const a = xe
  const b = ye * yt + ze * cyt

  vertex[0] = a * cxt - b * xt
  vertex[1] = ye * cyt + ze * yt
  vertex[2] = -a * xt + b * cxt
  return vertex
}

const ellipticRotate = (vertex, offset) => {
  const [xe, ye, ze] = vertex
  let [xt, yt] = offset
  yt *= -1
  xt = clamp(xt, -1, 1)
  yt = clamp(yt, -1, 1)

  const cxt = Math.sqrt(1 - xt * xt)
  const cyt = Math.sqrt(1 - yt * yt)
  const a = xe
  const b = ye * yt + ze * cyt

  vertex[0] = a * cxt + b * xt
  vertex[1] = ye * cyt - ze * yt
  vertex[2] = -a * xt + b * cxt
  return vertex
}

export const curvatureRotate = (vertex, offset) => {
  if (curvature === 0) {
    return parabolicTranslate(vertex, offset)
  }
  const v = toUnit(vertex, curvature)
  const [dx, dy] = offset
  const rotated =
    curvature < 0
      ? hyperbolicRotate(v, [dx * scaleFor(curvature), dy])
      : ellipticRotate(v, [dx, dy])
  const back = fromUnit(rotated, curvature)
  for (let i = 0; i < 3; i++) {
    vertex[i] = back[i]
  }
  return vertex
}

export const getPoints = (center, width, height) => {
  // In spherical mode the camera is inside the sphere, so the image is
  // mirrored; negating the half-extents keeps boxes facing the viewer.
  const flip = curvature > 0 ? -1 : 1
  const w2 = (flip * width) / 2
  const h2 = (flip * height) / 2
  return [
    curvatureTranslate(xy([w2, h2]), center),
    curvatureTranslate(xy([w2, -h2]), center),
    curvatureTranslate(xy([-w2, -h2]), center),
    curvatureTranslate(xy([-w2, h2]), center),
  ]
}

// Great-circle interpolation on the unit sphere.
export const slerp = (u, v, step) => {
  const d = Math.acos(clamp(dot(u, v, 1), -1, 1))
  const s = Math.sin(d)
  const count = curveCount(step)

  if (Math.abs(s) < 1e-9) {
    if (d < 1e-9) {
      return sample(count, () => [...u])
    }
    const w = orthogonal(u)
    return sample(count, t => {
      const a = Math.cos(d * t)
      const b = Math.sin(d * t)
      return [a * u[0] + b * w[0], a * u[1] + b * w[1], a * u[2] + b * w[2]]
    })
  }

  return sample(count, t => {
    const a = Math.sin((1 - t) * d) / s
    const b = Math.sin(t * d) / s
    return [u[0] * a + v[0] * b, u[1] * a + v[1] * b, u[2] * a + v[2] * b]
  })
}

// Geodesic interpolation on the unit hyperboloid (upper sheet).
export const hlerp = (u, v, step) => {
  const d = Math.acosh(Math.max(1, dot(u, v, -1)))
  const s = Math.sinh(d)
  const count = curveCount(step)

  if (s < 1e-9) {
    return sample(count, () => [...u])
  }

  return sample(count, t => {
    const tt = d * t
    const a = Math.sinh(d - tt) / s
    const b = Math.sinh(tt) / s
    return [u[0] * a + v[0] * b, u[1] * a + v[1] * b, u[2] * a + v[2] * b]
  })
}

export const curve = (p, q, curveStep, c = curvature) => {
  if (c === 0) {
    return sample(curveCount(curveStep), t => [
      p[0] + (q[0] - p[0]) * t,
      p[1] + (q[1] - p[1]) * t,
      p[2] + (q[2] - p[2]) * t,
    ])
  }
  const u = toUnit(p, c)
  const v = toUnit(q, c)
  const points = c < 0 ? hlerp(u, v, curveStep) : slerp(u, v, curveStep)
  return points.map(point => fromUnit(point, c))
}

// Outward normal of the quadric k(x²+y²)+z²=1 at a surface point: the
// gradient (kx, ky, z), normalised. Used by the stroke ribbons to offset
// along the surface instead of in screen space.
export const surfaceNormal = (point, c = curvature) => {
  const n = [c * point[0], c * point[1], point[2]]
  const len = Math.hypot(n[0], n[1], n[2]) || 1
  return [n[0] / len, n[1] / len, n[2] / len]
}

export const normalize = (point, c = curvature) => {
  if (c === 0) {
    return [point[0] / point[2], point[1] / point[2], 1]
  }
  const value = dot(point, point, c)
  if (Math.abs(value) < 1e-12) {
    return [0, 0, 1]
  }
  const sign = c < 0 && point[2] < 0 ? -1 : 1
  const k = sign / Math.sqrt(Math.abs(value))
  return [point[0] * k, point[1] * k, point[2] * k]
}

// Accepts a plain [x, y, z] array or an object with x/y/z components.
export const surfacePoint = point =>
  normalize(Array.isArray(point) ? point : [point.x, point.y, point.z])

// Scale a box outline (surface points) about its centre by `factor`. Each point
// is carried to the origin-centred frame, its chart coordinates are scaled, and
// it is carried back, so the scaling acts on the chart-space offsets the outline
// was built from (outlinePoints) and lands on the surface for any factor.
// Scaling the ambient points about the centre instead pushes them towards the
// light cone as the factor grows — the quadric value 1 + 2·f·(cosh d − 1)·(1 − f)
// heads for zero — where normalize() divides by ~0 and flings them off, blowing
// up the bounding radius that the force layout's collision push is keyed to.
export const scaleOutline = (points, center, factor) => {
  const origin = [0, 0, 1]
  return points.map(point => {
    const local = curvatureMove([...point], center, origin)
    const [u, v] = chartOf(local)
    return curvatureMove(xy([factor * u, factor * v]), origin, center)
  })
}

// Exact ray-quadric intersection for k(x²+y²)+z²=1: substitute the ray
// o + t·d into the quadric and solve the quadratic in t. The backdrop mesh
// is only a coarse tessellation of the quadric, so raycasting it lands on
// triangle planes that sit off the surface (a rotated box would leave the
// curved plane); solving directly keeps every unprojection exact. The nearest
// hit in front of the camera wins; a ray that misses returns null.
//
// Which sheet counts follows the backdrop shader (gl/shaders.js): for k < 0
// only the upper sheet (z > 0) is the diagram, but for k > 0 the whole sphere
// is the surface — the shader draws both hemispheres and the force layout
// carries boxes across the equator along great circles — so the unprojection
// must reach both too, or dragging would refuse the half the view shows.
export const raySurface = (o, d, c = curvature) => {
  const a = c * (d[0] * d[0] + d[1] * d[1]) + d[2] * d[2]
  const b = 2 * (c * (o[0] * d[0] + o[1] * d[1]) + o[2] * d[2])
  const e = c * (o[0] * o[0] + o[1] * o[1]) + o[2] * o[2] - 1
  let roots
  if (Math.abs(a) < 1e-12) {
    // Ray parallel to the plane (k = 0): no crossing unless it lies in it.
    if (Math.abs(b) < 1e-12) {
      return null
    }
    roots = [-e / b]
  } else {
    const disc = b * b - 4 * a * e
    if (disc < 0) {
      return null
    }
    const sq = Math.sqrt(disc)
    roots = [(-b - sq) / (2 * a), (-b + sq) / (2 * a)]
  }
  // For k <= 0 the diagram is the z > 0 sheet; for k > 0 both hemispheres are
  // part of the surface, so any hit in front of the camera counts.
  const upperOnly = c <= 0
  let best = null
  for (const t of roots) {
    if (t <= 0 || (upperOnly && o[2] + t * d[2] <= 0)) {
      continue
    }
    if (best === null || t < best) {
      best = t
    }
  }
  if (best === null) {
    return null
  }
  return [o[0] + best * d[0], o[1] + best * d[1], o[2] + best * d[2]]
}
