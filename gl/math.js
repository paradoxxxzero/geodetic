// Minimal linear algebra for the WebGL2 renderer, replacing the handful of
// Three.js math classes the app used (Vector2/Vector3/Matrix4/Box3/Sphere and
// Raycaster). Points and directions are plain [x, y, z] arrays to match the
// array-based geodesic math in ../math.js; matrices are column-major
// Float32Array(16), the layout WebGL expects.

export const v3 = (x = 0, y = 0, z = 0) => [x, y, z]
export const v3copy = a => [a[0], a[1], a[2]]
export const v3add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const v3sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const v3scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s]
export const v3dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const v3cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const v3length = a => Math.hypot(a[0], a[1], a[2])
export const v3distance = (a, b) => v3length(v3sub(a, b))
export const v3normalize = a => {
  const len = v3length(a)
  return len > 1e-12 ? v3scale(a, 1 / len) : [0, 0, 0]
}
export const v3lerp = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]

// Transform a point (w = 1) or a direction (w = 0) by a column-major mat4.
export const v3transform = (m, a, w = 1) => {
  const [x, y, z] = a
  const out = [0, 0, 0, 0]
  for (let i = 0; i < 3; i++) {
    out[i] = m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i] * w
  }
  return out.slice(0, 3)
}

export const m4identity = () =>
  new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])

// Right-handed perspective projection (same convention as OpenGL/Three.js).
// `zoom` scales the frustum like Three.js PerspectiveCamera.zoom.
export const m4perspective = (fovY, aspect, near, far, zoom = 1) => {
  const f = zoom / Math.tan(fovY / 2)
  const nf = 1 / (near - far)
  const out = new Float32Array(16)
  out[0] = f / aspect
  out[5] = f
  out[10] = (far + near) * nf
  out[11] = -1
  out[14] = 2 * far * near * nf
  return out
}

// View matrix looking from `eye` at `target` with the given up vector.
export const m4lookAt = (eye, target, up) => {
  const z = v3normalize(v3sub(eye, target))
  let x = v3cross(up, z)
  if (v3length(x) < 1e-6) {
    // eye and target aligned with up: nudge to avoid a degenerate basis.
    x = v3cross([up[1] || 1, up[0], up[2]], z)
  }
  x = v3normalize(x)
  const y = v3cross(z, x)
  const out = new Float32Array(16)
  out[0] = x[0]
  out[1] = y[0]
  out[2] = z[0]
  out[4] = x[1]
  out[5] = y[1]
  out[6] = z[1]
  out[8] = x[2]
  out[9] = y[2]
  out[10] = z[2]
  out[12] = -v3dot(x, eye)
  out[13] = -v3dot(y, eye)
  out[14] = -v3dot(z, eye)
  out[15] = 1
  return out
}

export const m4multiply = (a, b) => {
  const out = new Float32Array(16)
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0
      for (let k = 0; k < 4; k++) {
        sum += a[k * 4 + row] * b[col * 4 + k]
      }
      out[col * 4 + row] = sum
    }
  }
  return out
}

// General 4x4 inverse (used to unproject screen points back to world space).
export const m4invert = m => {
  const out = new Float32Array(16)
  const [
    a00,
    a01,
    a02,
    a03,
    a10,
    a11,
    a12,
    a13,
    a20,
    a21,
    a22,
    a23,
    a30,
    a31,
    a32,
    a33,
  ] = m
  const b00 = a00 * a11 - a01 * a10
  const b01 = a00 * a12 - a02 * a10
  const b02 = a00 * a13 - a03 * a10
  const b03 = a01 * a12 - a02 * a11
  const b04 = a01 * a13 - a03 * a11
  const b05 = a02 * a13 - a03 * a12
  const b06 = a20 * a31 - a21 * a30
  const b07 = a20 * a32 - a22 * a30
  const b08 = a20 * a33 - a23 * a30
  const b09 = a21 * a32 - a22 * a31
  const b10 = a21 * a33 - a23 * a31
  const b11 = a22 * a33 - a23 * a32
  let det =
    b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06
  if (!det) {
    return null
  }
  det = 1 / det
  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det
  return out
}

// Column vectors of a mat4 (camera right/up/forward for panning).
export const m4column = (m, i) => [m[i * 4], m[i * 4 + 1], m[i * 4 + 2]]

// World -> clip -> NDC for a point, given view and projection matrices.
export const project = (viewProj, point, out) => {
  const [x, y, z] = point
  const cx = viewProj[0] * x + viewProj[4] * y + viewProj[8] * z + viewProj[12]
  const cy = viewProj[1] * x + viewProj[5] * y + viewProj[9] * z + viewProj[13]
  const cz = viewProj[2] * x + viewProj[6] * y + viewProj[10] * z + viewProj[14]
  const cw = viewProj[3] * x + viewProj[7] * y + viewProj[11] * z + viewProj[15]
  const iw = cw ? 1 / cw : 1
  if (out) {
    out[0] = cx * iw
    out[1] = cy * iw
    out[2] = cz * iw
    return out
  }
  return [cx * iw, cy * iw, cz * iw]
}

// NDC -> world ray origin/direction for a perspective camera. `ndc` is in
// [-1, 1]; returns { origin, direction } with a unit direction.
export const rayFromNdc = (invViewProj, origin, ndc) => {
  const near = project(invViewProj, [ndc[0], ndc[1], -1])
  const far = project(invViewProj, [ndc[0], ndc[1], 1])
  return { origin: v3copy(origin), direction: v3normalize(v3sub(far, near)) }
}

// Möller–Trumbore ray/triangle intersection. Returns t (distance along the ray)
// or -1 when the ray misses.
export const rayTriangle = (origin, direction, a, b, c) => {
  const edge1 = v3sub(b, a)
  const edge2 = v3sub(c, a)
  const p = v3cross(direction, edge2)
  const det = v3dot(edge1, p)
  if (Math.abs(det) < 1e-9) {
    return -1
  }
  const invDet = 1 / det
  const tvec = v3sub(origin, a)
  const u = v3dot(tvec, p) * invDet
  if (u < 0 || u > 1) {
    return -1
  }
  const q = v3cross(tvec, edge1)
  const v = v3dot(direction, q) * invDet
  if (v < 0 || u + v > 1) {
    return -1
  }
  return v3dot(edge2, q) * invDet
}

// Ray/sphere intersection (bounding-sphere culling). Returns the nearest
// positive t or -1.
export const raySphere = (origin, direction, center, radius) => {
  const oc = v3sub(origin, center)
  const b = v3dot(direction, oc)
  const c = v3dot(oc, oc) - radius * radius
  const disc = b * b - c
  if (disc < 0) {
    return -1
  }
  const sq = Math.sqrt(disc)
  const t0 = -b - sq
  const t1 = -b + sq
  if (t0 > 0) {
    return t0
  }
  return t1 > 0 ? t1 : -1
}

// Axis-aligned bounds over a list of points (replaces Three.js Box3 for
// fitView): { min, max, center, radius }.
export const boundsOf = points => {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  points.forEach(p => {
    for (let i = 0; i < 3; i++) {
      if (p[i] < min[i]) min[i] = p[i]
      if (p[i] > max[i]) max[i] = p[i]
    }
  })
  const center = [
    (min[0] + max[0]) / 2,
    (min[1] + max[1]) / 2,
    (min[2] + max[2]) / 2,
  ]
  let radius = 0
  points.forEach(p => {
    radius = Math.max(radius, v3distance(p, center))
  })
  return { min, max, center, radius }
}
