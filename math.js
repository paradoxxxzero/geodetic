// One projective model for all three geometries:
//   hyperbolic: x² + y² - z² = -1 (upper sheet, z > 0)
//   spherical:  x² + y² + z² =  1
//   Euclidean:  z = 1
// The camera sits just outside the origin and looks towards +z, so perspective
// compresses the infinite hyperbolic sheet into a disk on screen.

export let curvature = location.search.includes('spheric')
  ? 1
  : location.search.includes('euclidean')
    ? 0
    : -1

export const setCurvature = c => {
  curvature = c
}

const clamp = (v, min, max) => Math.min(max, Math.max(min, v))

export const dot = ([xa, ya, za], [xb, yb, zb], c = curvature) =>
  xa * xb + ya * yb + c * za * zb

export const cross = ([x1, y1, z1], [x2, y2, z2]) => [
  y1 * z2 - y2 * z1,
  z1 * x2 - z2 * x1,
  x1 * y2 - x2 * y1,
]

// Number of samples a curve() call always returns. Keeping it fixed lets the
// box/link geometry allocate its buffers once and reuse them every frame.
export const curveCount = step => Math.max(2, Math.round(1 / step) + 1)

const sample = (count, at) => {
  const points = new Array(count)
  for (let i = 0; i < count; i++) {
    points[i] = at(i / (count - 1))
  }
  return points
}

// Unit vector orthogonal to v, used to pick a great circle through antipodes.
const orthogonal = ([x, y, z]) => {
  const axis = Math.abs(z) < 0.9 ? [0, 0, 1] : [1, 0, 0]
  const w = cross(axis, [x, y, z])
  const n = Math.hypot(w[0], w[1], w[2])
  return n < 1e-12 ? [1, 0, 0] : [w[0] / n, w[1] / n, w[2] / n]
}

// `offset` is a point of the model standing for "the translation that takes
// the origin there". xy() is the inverse of chartOf() for each curvature.
export const xy = ([x, y]) =>
  curvatureTranslate(
    [0, 0, 1],
    [-x, y, curvature < 0 ? Math.sqrt(x * x + y * y + 1) : 1]
  )

export const curvatureRotate = (vertex, offset) => {
  curvature < 0
    ? hyperbolicRotate(vertex, offset)
    : curvature > 0
      ? ellipticRotate(vertex, offset)
      : parabolicTranslate(vertex, offset)
  return vertex
}

export const curvatureTranslate = (vertex, offset) => {
  curvature < 0
    ? hyperbolicTranslate(vertex, offset)
    : curvature > 0
      ? ellipticTranslate(vertex, offset)
      : parabolicTranslate(vertex, offset)
  return vertex
}

export const getPoints = (center, width, height) => {
  // In spherical mode the camera is inside the sphere, so the image is mirrored;
  // negating the half-extents keeps boxes facing the viewer.
  const w2 = ((curvature > 0 ? -1 : 1) * width) / 2
  const h2 = ((curvature > 0 ? -1 : 1) * height) / 2

  return [
    curvatureTranslate(xy([w2, h2]), center),
    curvatureTranslate(xy([w2, -h2]), center),
    curvatureTranslate(xy([-w2, -h2]), center),
    curvatureTranslate(xy([-w2, h2]), center),
  ]
}

// Translation as two reflections: first in the bisector plane of the origin
// and the target, then in the plane spanned by the origin and the direction.
export const hyperbolicTranslate = (vertex, offset) => {
  if (offset[0] === 0 && offset[1] === 0) {
    return vertex
  }
  const o = [0, 0, 1]

  const tp1 = [offset[0], offset[1], offset[2] + 1]
  const tx1 = cross(offset, o)
  // The z component flips sign under the Lorentzian metric.
  tx1[2] *= -1

  const b = cross(tp1, tx1)
  const bb = dot(b, b)
  if (bb === 0) {
    return vertex
  }

  // reflect across bisector
  const k = (2 * dot(vertex, b)) / bb
  vertex[0] -= k * b[0]
  vertex[1] -= k * b[1]
  vertex[2] -= k * b[2]

  // reflect direction of t
  const n = [offset[0], offset[1], 0]
  const nn = dot(n, n)
  if (nn !== 0) {
    const l = (2 * dot(n, [vertex[0], vertex[1], 0])) / nn
    vertex[0] -= l * n[0]
    vertex[1] -= l * n[1]
  }

  return vertex
}

export const ellipticTranslate = (vertex, offset) => {
  // The origin offset (xy([0, 0]) on the sphere) is the identity translation.
  // Negating x/y here used to send points to their antipodes instead.
  if (offset[0] === 0 && offset[1] === 0) {
    return vertex
  }
  const o = [0, 0, 1]

  const tp1 = [offset[0], offset[1], offset[2] + 1]
  const tx1 = cross(offset, o)

  const b = cross(tp1, tx1)
  const bb = dot(b, b)
  if (bb === 0) {
    return vertex
  }

  // reflect across bisector
  const k = (2 * dot(vertex, b)) / bb
  vertex[0] -= k * b[0]
  vertex[1] -= k * b[1]
  vertex[2] -= k * b[2]

  // reflect direction of t
  const n = [offset[0], offset[1], 0]
  const nn = dot(n, n)
  if (nn !== 0) {
    const l = (2 * dot(n, [vertex[0], vertex[1], 0])) / nn
    vertex[0] -= l * n[0]
    vertex[1] -= l * n[1]
  }

  vertex[0] *= -1
  vertex[1] *= -1
  return vertex
}

export const hyperbolicRotate = (vertex, offset) => {
  const [xe, ye, ze] = vertex
  let [xt, yt] = offset
  // Empirical sensitivity curve: a constant angular rate feels far too fast
  // near the centre of the disk, so taper it with tanh(1 / |dy|).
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

const parabolicTranslate = (vertex, offset) => {
  vertex[0] += offset[0]
  vertex[1] += offset[1]
  vertex[2] = 1
  return vertex
}

// Great-circle interpolation on the sphere. `reverse` follows the complementary
// arc, which is what the grid uses to draw complete great circles.
export const slerp = (u, v, step, reverse = false) => {
  const d = Math.acos(clamp(dot(u, v, 1), -1, 1))
  const o = reverse ? 2 * Math.PI - d : d
  const s = Math.sin(o)
  const count = curveCount(step)

  if (Math.abs(s) < 1e-9) {
    if (d < 1e-9) {
      return sample(count, () => [u[0], u[1], u[2]])
    }
    // Antipodal points: any perpendicular great circle will do.
    const w = orthogonal(u)
    return sample(count, t => {
      const a = Math.cos(o * t)
      const b = Math.sin(o * t)
      return [a * u[0] + b * w[0], a * u[1] + b * w[1], a * u[2] + b * w[2]]
    })
  }

  return sample(count, t => {
    const a = Math.sin((1 - t) * o) / s
    const b = Math.sin(t * o) / s
    return [u[0] * a + v[0] * b, u[1] * a + v[1] * b, u[2] * a + v[2] * b]
  })
}

// Geodesic interpolation on the upper hyperboloid. With `reverse`, continue
// the same geodesic past both endpoints towards the horizon; a hyperbolic
// geodesic has no closing arc, but it does extend indefinitely.
export const hlerp = (u, v, step, reverse = false) => {
  const d = Math.acosh(Math.max(1, -dot(u, v, -1)))
  const s = Math.sinh(d)
  const count = reverse ? 3 * curveCount(step) : curveCount(step)

  if (s < 1e-9) {
    return sample(count, () => [u[0], u[1], u[2]])
  }

  const start = reverse ? -d : 0
  const span = reverse ? 3 * d : d
  return sample(count, t => {
    const tt = start + span * t
    const a = Math.sinh(d - tt) / s
    const b = Math.sinh(tt) / s
    return [u[0] * a + v[0] * b, u[1] * a + v[1] * b, u[2] * a + v[2] * b]
  })
}

export const curve = (u, v, curveStep, c = curvature, reverse = false) => {
  if (c > 0) {
    return slerp(u, v, curveStep, reverse)
  } else if (c < 0) {
    return hlerp(u, v, curveStep, reverse)
  }
  return sample(curveCount(curveStep), t => [
    u[0] + (v[0] - u[0]) * t,
    u[1] + (v[1] - u[1]) * t,
    u[2] + (v[2] - u[2]) * t,
  ])
}

// Inverse of xy() on the sphere, in the stereographic-like chart used by xy().
export const project = ([x, y, z]) => {
  const nr = 2 / (1 + z)
  return [-x * nr, y * nr]
}

export const unproject = ([x, y]) => {
  x *= 0.5
  y *= 0.5
  const nr = 2 / (1 + x * x + y * y)
  return [x * nr, y * nr, nr - 1]
}

// 2D coordinates that xy() maps back to `point`. Used when switching
// curvature so a round trip (A -> B -> A) lands exactly where it started.
export const chartOf = (point, c = curvature) =>
  c > 0 ? project(point) : [-point[0], point[1]]

export const normalize = ([x, y, z], c = curvature) => {
  if (c === 0) {
    return [x / z, y / z, 1]
  }
  const nr = c * x * x + c * y * y + z * z
  if (Math.abs(nr) < 1e-12) {
    return [0, 0, 1]
  }
  // Off-model points (e.g. a raycast hit) can have spacelike coordinates;
  // using the magnitude keeps them from producing NaNs. The z sign keeps
  // hyperbolic points on the upper sheet.
  const k = (c === -1 ? Math.sign(z) || 1 : 1) / Math.sqrt(Math.abs(nr))
  return [x * k, y * k, z * k]
}

// Snap a raycast hit on the visible surface onto the exact model.
export const surfacePoint = point =>
  curvature === 0
    ? [point.x, point.y, 1]
    : normalize([point.x, point.y, point.z])
