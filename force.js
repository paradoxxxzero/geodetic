// Force-directed layout on the curved surface.
//
// The simulation lives on the quadric: distances are geodesic, forces act
// along geodesics (tangent vectors at each box centre), and every step carries
// a box rigidly with curvatureMove so it stays on the surface and undeformed.
// Pairwise repulsion spreads the boxes, link springs pull linked boxes towards
// a rest length derived from their sizes, a weak pull towards the origin keeps
// the diagram in view on the unbounded hyperbolic sheet, and a size-aware
// collision push (see collision.js) keeps overlapping boxes apart so the
// equilibrium never overlaps. The toolbar toggle animates until the motion
// settles, then stops; pressing it again re-runs from the current layout.
import { boxes, links } from './objects'
import { render } from './render'
import { record } from './history'
import { curvature, curvatureMove, dot } from './math'
import { chartPoly, bounds, boxesOverlap, overlapDepth } from './collision'

const REPULSION = 0.02
const SPRING = 0.02
const CENTER_PULL = 0.02
// Collision is a spring-like penalty: while two boxes overlap, the push scales
// with the minimum translation distance between their outlines (the chart-space
// overlap depth, see collision.js), so a slight overlap eases apart smoothly
// and a deep one shoves hard (up to the cap). The depth eases to zero exactly
// at contact, so the push fades out instead of snapping between 0 and the cap —
// a constant push kept overlapping boxes at the step cap until they overshot
// the contact distance and scattered into fresh overlaps, so big boxes
// vibrated against each other and the layout never settled. K = 2 with
// ALPHA = 0.5 resolves a slight overlap (depth p) in about one step (step ≈ p).
const COLLISION_K = 2
const COLLISION_MAX = 0.3
const MAX_STEP = 0.04
const SETTLE = 1e-3
const SUBSTEPS = 2
// Overdamped relaxation: the step length is proportional to the net force, so
// the layout slides to equilibrium and stops when the forces balance. There is
// no momentum, so nothing can overshoot or run away on the curved surface.
const ALPHA = 0.5
// Safety net: the spherical and Euclidean landscapes converge slowly, so stop
// after this many frames even if the motion has not fully settled.
const MAX_FRAMES = 300

let running = false
// Persistent mode (long press): keep simulating until pressed again instead of
// stopping once the motion settles, so the layout keeps adjusting (e.g. while
// boxes are dragged).
let persistent = false
let frame = 0
// Set when the persistent loop has parked itself because the layout came to
// rest; wake() resumes it on the next interaction. Parking (instead of keeping
// the rAF alive while skipping the draw) is what avoids the browser throttling
// an idle frame loop down to ~1fps.
let parked = false
let elapsed = 0
// Strength multiplier for the driving forces (repulsion, link springs and
// centering); 1 is the tuned default. The collision push stays unscaled, so
// overlaps still resolve at any strength.
let forceStrength = 1
const pinned = new Set()

const scaleFor = c => (c === 0 ? 1 : Math.sqrt(Math.abs(c)))
// Chart-scale surface points <-> the unit hyperboloid/sphere the ±1 geodesic
// formulas expect.
const unit = p => [p[0] * scaleFor(curvature), p[1] * scaleFor(curvature), p[2]]
const ununit = p => [
  p[0] / scaleFor(curvature),
  p[1] / scaleFor(curvature),
  p[2],
]

const add = (a, b) => {
  a[0] += b[0]
  a[1] += b[1]
  a[2] += b[2]
}
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s]
const norm = v => {
  const len = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / len, v[1] / len, v[2] / len]
}

// Geodesic distance between two unit surface points. The polar form equals
// cosh(d) on the hyperboloid and cos(d) on the sphere.
const distance = (u, v) => {
  if (curvature === 0) {
    return Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2])
  }
  const d = dot(u, v, curvature < 0 ? -1 : 1)
  return curvature < 0
    ? Math.acosh(Math.max(1, d))
    : Math.acos(Math.min(1, Math.max(-1, d)))
}

// Euclidean-unit tangent at u pointing towards v. Forces are summed in the
// ambient Euclidean space, so tangents are normalised in the Euclidean sense;
// step() converts to the surface metric when it needs it.
const tangentTo = (u, v) => {
  if (curvature === 0) {
    return norm([v[0] - u[0], v[1] - u[1], v[2] - u[2]])
  }
  const c = curvature < 0 ? -1 : 1
  const uv = dot(u, v, c)
  return norm([v[0] - u[0] * uv, v[1] - u[1] * uv, v[2] - u[2] * uv])
}

// Move u along the geodesic with (Euclidean-unit) tangent w by arc length s.
const step = (u, w, s) => {
  if (curvature === 0) {
    return [u[0] + w[0] * s, u[1] + w[1] * s, u[2] + w[2] * s]
  }
  // The geodesic formula needs a unit tangent in the surface metric.
  const c = curvature < 0 ? -1 : 1
  const n = Math.sqrt(Math.abs(dot(w, w, c))) || 1
  const wl = [w[0] / n, w[1] / n, w[2] / n]
  if (curvature < 0) {
    const ch = Math.cosh(s)
    const sh = Math.sinh(s)
    return [
      ch * u[0] + sh * wl[0],
      ch * u[1] + sh * wl[1],
      ch * u[2] + sh * wl[2],
    ]
  }
  const co = Math.cos(s)
  const si = Math.sin(s)
  return [
    co * u[0] + si * wl[0],
    co * u[1] + si * wl[1],
    co * u[2] + si * wl[2],
  ]
}

// One integration step; returns the largest box speed (for settling).
const stepSim = () => {
  const us = boxes.map(box => unit(box.center))
  const forces = boxes.map(() => [0, 0, 0])

  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      // The floor keeps overlapping boxes from producing an enormous force.
      const d = Math.max(0.2, distance(us[i], us[j]))
      const f = (REPULSION * forceStrength) / (d * d)
      // Each box is pushed away from its partner along the geodesic tangent AT
      // ITS OWN centre. Sharing one tangent vector would put a non-tangent
      // component into the other box's force and derail its step.
      add(forces[i], mul(tangentTo(us[i], us[j]), -f))
      add(forces[j], mul(tangentTo(us[j], us[i]), -f))
    }
  }

  links.forEach(link => {
    const i = boxes.indexOf(link.boxes[0])
    const j = boxes.indexOf(link.boxes[1])
    if (i < 0 || j < 0) {
      return
    }
    const d = Math.max(0.05, distance(us[i], us[j]))
    const rest = 0.5 * (link.boxes[0].width + link.boxes[1].width) + 0.5
    const f = SPRING * forceStrength * (d - rest)
    // Attraction (f > 0) pulls each end towards the other, repulsion (f < 0)
    // pushes them apart, each along the tangent at its own centre.
    add(forces[i], mul(tangentTo(us[i], us[j]), f))
    add(forces[j], mul(tangentTo(us[j], us[i]), f))
  })

  // Weak pull towards the origin so the diagram stays in view.
  const origin = unit([0, 0, 1])
  boxes.forEach((box, i) => {
    const d = distance(us[i], origin)
    add(
      forces[i],
      mul(tangentTo(us[i], origin), CENTER_PULL * forceStrength * d)
    )
  })

  // Size-aware collision: while two boxes overlap, push them apart along the
  // geodesic tangent so the equilibrium never overlaps (the repulsion above is
  // size-blind). The push scales with the minimum translation distance between
  // the outlines (overlapDepth in collision.js), capped at COLLISION_MAX. That
  // depth eases smoothly to zero as the outlines just touch, so the push fades
  // out at contact. (The old bounding-sphere interpenetration was still large
  // when the outlines touched, so the push snapped between 0 and the cap at
  // contact and the layout chattered: collision shoved a box out, the springs
  // eased it back in, and collision shoved it out again.)
  const polys = boxes.map(chartPoly)
  const boundsList = boxes.map(bounds)
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (!boxesOverlap(polys[i], polys[j], boundsList[i], boundsList[j])) {
        continue
      }
      const depth = overlapDepth(polys[i], polys[j])
      const push = Math.min(COLLISION_K * Math.max(0, depth), COLLISION_MAX)
      if (push <= 0) {
        continue
      }
      add(forces[i], mul(tangentTo(us[i], us[j]), -push))
      add(forces[j], mul(tangentTo(us[j], us[i]), -push))
    }
  }

  let maxSpeed = 0
  boxes.forEach((box, i) => {
    if (pinned.has(box)) {
      return
    }
    const f = forces[i]
    const fmag = Math.hypot(f[0], f[1], f[2])
    if (fmag < 1e-7) {
      return
    }
    // Overdamped relaxation: slide along the net force a distance proportional
    // to its magnitude, so the motion eases into equilibrium and stops.
    const w = tangentTo(us[i], [
      us[i][0] + f[0],
      us[i][1] + f[1],
      us[i][2] + f[2],
    ])
    const stepSize = Math.min(ALPHA * fmag, MAX_STEP)
    const nu = step(us[i], w, stepSize)
    maxSpeed = Math.max(maxSpeed, stepSize)

    // Carry the box rigidly: the isometry maps the old centre onto the new
    // one, keeping every outline point on the quadric. The geometry refill is
    // left to the render() that follows (its update() rewrites every box once),
    // so the simulation only moves state here — calling updateBox per substep
    // would redo identical geometry up to three times per frame.
    const from = box.center
    const to = ununit(nu)
    box.points = box.points.map(point => curvatureMove([...point], from, to))
    box.center = to
  })
  return maxSpeed
}

const stop = () => {
  running = false
  persistent = false
  cancelAnimationFrame(frame)
  window.dispatchEvent(new Event('geodetic:force'))
}

const loop = () => {
  if (!running) {
    return
  }
  let speed = 0
  for (let i = 0; i < SUBSTEPS; i++) {
    speed = stepSim()
  }
  elapsed++
  const idle = speed < SETTLE
  if (!persistent && (idle || elapsed > MAX_FRAMES)) {
    stop()
    return
  }
  // Persistent mode: while the layout is at rest and nothing is being dragged
  // there is nothing to redraw, so park the loop instead of requesting frames
  // for identical pictures. Keeping the rAF alive while skipping the draw is
  // what lets the browser throttle the idle loop to ~1fps (the tail stutter);
  // parking removes the idle rAF entirely and wake() resumes on interaction.
  if (idle && !pinned.size) {
    parked = true
    return
  }
  render()
  frame = requestAnimationFrame(loop)
}

// Resume a parked persistent loop. Drag/resize pin their boxes (pinBoxes) and
// diagram edits call resolveOverlaps(), which wake a parked loop so the layout
// re-settles around the change; a no-op unless the loop is actually parked.
export const wake = () => {
  if (parked && running && persistent) {
    parked = false
    frame = requestAnimationFrame(loop)
  }
}

export const isForceRunning = () => running

export const getForceStrength = () => forceStrength
// The clamp keeps the simulation sane for any caller; wake() lets a parked
// persistent loop re-settle around the new force balance.
export const setForceStrength = value => {
  forceStrength = Math.max(0, Math.min(3, value))
  wake()
}

const start = asPersistent => {
  if (!boxes.length) {
    return false
  }
  // One undo step covers the whole layout run.
  record()
  running = true
  persistent = asPersistent
  elapsed = 0
  parked = false
  pinned.clear()
  frame = requestAnimationFrame(loop)
  window.dispatchEvent(new Event('geodetic:force'))
  return true
}

// Short press: one-shot pass that stops once the motion settles (or stop the
// run that is in flight).
export const toggleForce = () => {
  if (running) {
    stop()
    return false
  }
  return start(false)
}

// Long press: enable the layout persistently — it keeps simulating until
// pressed again. Pressing again while persistent stops it; a long press over a
// one-shot pass in flight holds it open instead of restarting.
export const toggleForcePersistent = () => {
  if (running && persistent) {
    stop()
    return false
  }
  if (running) {
    persistent = true
    window.dispatchEvent(new Event('geodetic:force'))
    return true
  }
  return start(true)
}

// Boxes being dragged (or handle-resized) are held still while the layout
// runs, so the simulation does not fight the pointer. Pinning also wakes a
// parked persistent loop: the user is interacting, so the layout should run.
export const pinBoxes = list => {
  list.forEach(box => pinned.add(box))
  wake()
}
export const unpinBoxes = () => pinned.clear()
export const isPinned = box => pinned.has(box)

// Replacing the diagram (New / file load / DOT apply / undo / redo) invalidates
// any in-flight layout pass: it was started for the previous diagram and must
// not keep moving the fresh boxes — especially ones that carry an explicit
// position. A coordinate-less load starts its own pass right after restore(),
// by which point this has already stopped the old one, so toggleForce() begins
// a clean run instead of cancelling the previous one.
window.addEventListener('geodetic:diagram-replaced', () => {
  if (running) {
    stop()
  }
})
