// Hand-drawn (Grid paper) treatment: a stable, object-attached wobble so box
// borders and link curves read as sketched by hand rather than plotted by a
// machine.
//
// The noise is a sum of a few sine octaves with seeded phases and INTEGER
// frequencies, which makes it smooth, deterministic and seamless around closed
// loops. It depends only on the object's seed and the position along the
// stroke — never on world coordinates — so it never jitters between frames or
// slides as the diagram is dragged or re-embedded at a new curvature.
import { surfaceNormal } from './math'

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

// Stable string -> 32-bit seed (FNV-1a). Two objects with the same text wobble
// the same way, which is fine (and keeps the pattern stable across reloads).
export const seedOf = text => {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

// A seeded phase in [0, 2pi) for one octave.
const phase = (seed, octave) => {
  let h = seed ^ Math.imul(octave + 1, 0x9e3779b9)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h ^= h >>> 13
  return ((h >>> 0) / 4294967296) * Math.PI * 2
}

// Smooth periodic noise in ~[-1, 1] over t in [0, 1). Integer frequencies keep
// it seamless when t wraps (closed loops); the octaves add a little character.
export const wobbleNoise = (seed, t) => {
  let value = 0
  let amp = 1
  let total = 0
  for (let o = 0; o < 3; o++) {
    const freq = (o + 1) * 2
    value += Math.sin(t * freq * Math.PI * 2 + phase(seed, o)) * amp
    total += amp
    amp *= 0.5
  }
  return value / total
}

// Offset `points` along the in-surface perpendicular by smooth noise, so the
// wobble stays on the quadric instead of floating off it. `closed` wraps the
// tangent at the ends and uses a seamless periodic parameter; open curves use a
// [0,1] parameter and (with `taper`) fade the wobble to zero at the ends so
// link endpoints stay attached to their boxes and arrowheads. Returns a new
// array; `amount` is in world units.
export const wobble = (points, seed, amount, closed, taper = false) => {
  const count = points.length
  if (count < 3 || amount <= 0) {
    return points
  }
  const span = closed ? count : count - 1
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
  return points.map((p, i) => {
    const t = i / span
    let n = wobbleNoise(seed, t) * amount
    if (taper && !closed) {
      n *= Math.sin(Math.PI * t)
    }
    const side = norm(cross(tangentAt(i), surfaceNormal(p)))
    return [p[0] + side[0] * n, p[1] + side[1] * n, p[2] + side[2] * n]
  })
}
