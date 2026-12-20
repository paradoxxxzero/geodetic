// On-canvas transform handles for the single selected box in edit mode:
// corner/edge resize (free 2-axis), a rotate handle and a link handle.
// Handles are DOM overlays positioned by projecting the box's geodesic
// corners on every render; dragging them resizes, rotates or links the box.
import { Mesh } from './gl/mesh'
import { gl } from './gl/renderer'
import { createRibbon, fillRibbon } from './ribbon'
import { createStrokeMaterial, getLineWidth } from './lines'
import { boxes } from './objects'
import { camera, getMode, raycaster, render, scene } from './render'
import { connectBoxes, surfaceAtRay } from './actions'
import { record } from './history'
import { updateBox, applyCurvatureScale } from './box'
import { resolveOverlaps } from './collision'
import { outlinePoints } from './shapes'
import { curvatureSpin } from './math'
import { selectionColor } from './theme'
import { pinBoxes, unpinBoxes } from './force'

const CORNERS = ['nw', 'ne', 'se', 'sw']
const EDGES = ['n', 'e', 's', 'w']
const TYPES = [...CORNERS, ...EDGES, 'rotate', 'link']
const MIN_SIZE = 0.05
const MAX_SIZE = 20
const EDGE_MIN_PX = 90 // show edge handles only when the box is big on screen
const HANDLE_MIN_PX = 40 // hide every handle when the box is smaller on screen
const OUTSET = 26 // px the rotate/link handles sit outside the box
const COLLIDE_PX = 18 // handles closer than this read as one; spread them out
const CORNER_DIRS = { nw: [-1, -1], ne: [1, -1], sw: [-1, 1], se: [1, 1] }

// Inline icons for the two action handles so rotate and link are told apart
// at a glance (the resize handles stay plain squares). `currentColor` picks up
// the handle's themed accent colour; the circular-arrow vs. arrow-to-a-node
// silhouettes also differ in shape, not just detail.
const HANDLE_ICONS = {
  rotate:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">' +
    '<polyline points="21 4 21 10 15 10"/>' +
    '<path d="M20.5 15a9 9 0 1 1-2-9.4L21 10"/></svg>',
  link:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">' +
    '<line x1="3" y1="12" x2="13" y2="12"/>' +
    '<polyline points="9.5 8 13.5 12 9.5 16"/>' +
    '<circle cx="19" cy="12" r="2.4" fill="currentColor" stroke="none"/></svg>',
}

const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s]
const norm = a => {
  const n = Math.hypot(a[0], a[1], a[2])
  return n > 1e-12 ? mul(a, 1 / n) : [1, 0, 0]
}

const project = p => {
  const v = camera.project(p)
  return [
    ((v[0] + 1) / 2) * window.innerWidth,
    ((1 - v[1]) / 2) * window.innerHeight,
  ]
}

// The outline point(s) extreme along the screen direction (dx, dy) from the
// centre, so a handle sits on the shape's outline rather than on its bounding
// box (which floats off curved shapes like circles and diamonds). Several
// vertices can tie on a flat edge — a rectangle's top edge, a diamond's sloped
// side — so every point within `eps` of the best projection is averaged: that
// lands the handle on the edge's midpoint instead of an arbitrary tied vertex,
// and keeps corner handles clear of the edge handles a diamond's vertices
// would otherwise share.
const extremePoint = (pts, cx, cy, dx, dy, eps) => {
  const scores = pts.map(p => (p[0] - cx) * dx + (p[1] - cy) * dy)
  let best = -Infinity
  for (const s of scores) {
    if (s > best) {
      best = s
    }
  }
  let x = 0
  let y = 0
  let n = 0
  pts.forEach((p, i) => {
    if (scores[i] >= best - eps) {
      x += p[0]
      y += p[1]
      n += 1
    }
  })
  return [x / n, y / n]
}

// Point where the ray from (cx, cy) along (dx, dy) leaves the closed polygon,
// or null when it never does. Used to spread the handles apart on pointed
// shapes, where the diagonal and cardinal extremes collapse onto the same
// vertex (a wide diamond's left vertex is extreme in both directions).
const rayExit = (pts, cx, cy, dx, dy) => {
  const cross2 = (ux, uy, vx, vy) => ux * vy - uy * vx
  let best = null
  let bestT = Infinity
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i]
    const [bx, by] = pts[(i + 1) % pts.length]
    const den = cross2(dx, dy, bx - ax, by - ay)
    if (Math.abs(den) < 1e-12) {
      continue
    }
    const t = cross2(ax - cx, ay - cy, bx - ax, by - ay) / den
    const s = cross2(ax - cx, ay - cy, dx, dy) / den
    if (t > 0 && t < bestT && s >= 0 && s <= 1) {
      bestT = t
      best = [cx + dx * t, cy + dy * t]
    }
  }
  return best
}

let container = null
const handles = {}
let drag = null
let preview = null

const ensurePreview = () => {
  if (preview) {
    return preview
  }
  // One segment with round caps at both ends.
  const geometry = createRibbon({
    samples: 2,
    closed: false,
    fans: [0, 1],
  })
  preview = new Mesh(gl, geometry)
  preview.material = createStrokeMaterial(selectionColor)
  preview.visible = false
  preview.renderOrder = 3
  scene.add(preview)
  return preview
}

const updatePreview = (from, x, y) => {
  const line = ensurePreview()
  const p = [(2 * x) / window.innerWidth - 1, 1 - (2 * y) / window.innerHeight]
  raycaster.setFromCamera(p, camera)
  const hit = surfaceAtRay(raycaster.ray)
  const target = hit ?? from
  fillRibbon(line, [from, target], {
    halfWidth: getLineWidth() / 2,
    closed: false,
    fanIndices: [0, 1],
  })
  line.visible = true
}

// Which axes a handle edits, and the screen-direction sign for each axis.
const handleAxes = type => {
  if (CORNERS.includes(type)) {
    return { w: true, h: true }
  }
  if (type === 'n' || type === 's') {
    return { w: false, h: true }
  }
  return { w: true, h: false }
}

// The gesture manager owns the pointer listeners and calls these three; the
// handle drag keeps its own state but no longer attaches window listeners.
export const beginHandleDrag = (type, event) => {
  if (getMode() !== 'edit') {
    return
  }
  const box = boxes.find(b => b.selected)
  if (!box) {
    return
  }
  event.preventDefault()
  event.stopPropagation()
  const orig = box.points.map(p => [...p])
  const [cx, cy] = project(box.center)
  const [hx, hy] = [handles[type].offsetLeft, handles[type].offsetTop]
  const axes = handleAxes(type)
  drag = {
    type,
    box,
    orig,
    origW: box.width,
    origH: box.height,
    start: [event.clientX, event.clientY],
    // Rotate measures the pointer angle against the projected centre, so the
    // box turns with the drag regardless of where it sits on the curved
    // surface; the turn itself is applied as a surface isometry.
    screenCenter: [cx, cy],
    origCenter: [...box.center],
    // Rotation accumulates across gestures: the grab-time angle is the base the
    // screen delta is added to, so box.spin stays in step with the spun corners.
    origSpin: box.spin ?? 0,
    lastScreenAngle: Math.atan2(event.clientY - cy, event.clientX - cx),
    totalScreenAngle: 0,
    signX: hx >= cx ? 1 : -1,
    signY: hy >= cy ? 1 : -1,
    axes,
  }
  if (type !== 'link') {
    record()
    // Hold the box still while a force layout runs.
    pinBoxes([box])
  }
  if (type === 'link') {
    updatePreview(box.center, event.clientX, event.clientY)
  }
}

export const moveHandleDrag = event => {
  if (!drag) {
    return
  }
  const { box } = drag
  const dx = event.clientX - drag.start[0]
  const dy = event.clientY - drag.start[1]
  if (drag.type === 'link') {
    updatePreview(box.center, event.clientX, event.clientY)
    render()
    return
  }
  if (drag.type === 'rotate') {
    const [cx, cy] = drag.screenCenter
    const angle = Math.atan2(event.clientY - cy, event.clientX - cx)
    // Accumulate so the box keeps following past the ±π wrap.
    let delta = angle - drag.lastScreenAngle
    while (delta > Math.PI) {
      delta -= 2 * Math.PI
    }
    while (delta < -Math.PI) {
      delta += 2 * Math.PI
    }
    drag.lastScreenAngle = angle
    drag.totalScreenAngle += delta
    // The screen angle only drives the amount; the turn itself is a rigid
    // surface isometry about the grab-time centre, so the box stays on the
    // quadric and undeformed at any position and curvature. Rect boxes read
    // the spun corners; box.spin carries the same angle for the shapes that
    // rebuild from their local tessellation (see updateBox).
    box.points = drag.orig.map(point =>
      curvatureSpin([...point], drag.origCenter, drag.totalScreenAngle)
    )
    // Accumulate on the grab-time angle so repeated gestures compound, matching
    // the spun corners above (which start from the already-rotated orig).
    box.spin = drag.origSpin + drag.totalScreenAngle
    updateBox(box)
    render()
    return
  }
  // Resize: map the screen delta to world units using the box's on-screen size.
  const xs = drag.orig.map(project)
  const ys = drag.orig.map(project)
  const screenW = Math.max(
    1,
    Math.max(...xs.map(p => p[0])) - Math.min(...xs.map(p => p[0]))
  )
  const screenH = Math.max(
    1,
    Math.max(...ys.map(p => p[1])) - Math.min(...ys.map(p => p[1]))
  )
  const wppX = drag.origW / screenW
  const wppY = drag.origH / screenH
  const newW = drag.axes.w
    ? Math.min(
        MAX_SIZE,
        Math.max(MIN_SIZE, drag.origW + dx * wppX * drag.signX)
      )
    : drag.origW
  const newH = drag.axes.h
    ? Math.min(
        MAX_SIZE,
        Math.max(MIN_SIZE, drag.origH + dy * wppY * drag.signY)
      )
    : drag.origH
  box.width = newW
  box.height = newH
  // Regenerate the outline at the new size instead of scaling the grab-time
  // offsets in a tangent frame: on a curved surface that frame is not
  // orthogonal, so scaling 3D offsets drops each corner's normal component and
  // the re-projection inflates the box (even a no-op resize would not be a
  // no-op). outlinePoints maps the shape's local loop onto the quadric exactly,
  // the way createBox/reset build it; box.spin is re-applied so the rotation
  // survives and the curvature size scale keeps the apparent size consistent.
  box.points = outlinePoints(box.shape, box.center, newW, newH)
  if (box.spin) {
    box.points = box.points.map(p => curvatureSpin(p, box.center, box.spin))
  }
  applyCurvatureScale(box)
  updateBox(box)
  render()
}

export const endHandleDrag = event => {
  if (!drag) {
    return
  }
  const { type, box } = drag
  unpinBoxes()
  if (type === 'link') {
    const p = [
      (2 * event.clientX) / window.innerWidth - 1,
      1 - (2 * event.clientY) / window.innerHeight,
    ]
    raycaster.setFromCamera(p, camera)
    const hits = raycaster.intersectObjects(
      boxes.map(b => b.mesh),
      false
    )
    const target = hits.length
      ? boxes.find(b => b.mesh === hits[0].object)
      : null
    if (preview) {
      preview.visible = false
    }
    if (target && target !== box) {
      connectBoxes(box, target)
    } else {
      render()
    }
  }
  // A resize may have grown the box into a neighbour: spread them.
  resolveOverlaps()
  drag = null
}

const place = (el, x, y) => {
  el.style.left = `${x}px`
  el.style.top = `${y}px`
}

const positionHandles = box => {
  // Prefer the rendered border loop (the subdivided outline) so the handles sit
  // on the visible silhouette; fall back to the coarse outline for rectangles.
  const pts = (box.borderPoints || box.points).map(project)
  const [cx, cy] = project(box.center)
  const minX = Math.min(...pts.map(p => p[0]))
  const maxX = Math.max(...pts.map(p => p[0]))
  const minY = Math.min(...pts.map(p => p[1]))
  const maxY = Math.max(...pts.map(p => p[1]))
  const size = Math.min(maxX - minX, maxY - minY)
  // A far-away box is small on screen, and the fixed-size handles would then
  // cluster over the node and swallow the pointer events needed to move it.
  // Hide them until the box is big enough to grab around; zooming in brings
  // them back.
  if (size < HANDLE_MIN_PX) {
    container.style.display = 'none'
    return
  }
  container.style.display = 'block'
  const big = size > EDGE_MIN_PX
  // Points within this screen distance of the best projection count as the
  // same extreme, so a flat edge's vertices average to its midpoint.
  const eps = 0.02 * Math.hypot(maxX - minX, maxY - minY)

  // Handles sit on the outline: the four corners at the diagonal extremes and
  // the four edges at the cardinal ones (screen y grows downwards, so north
  // is -y). Resize scales the outline radially from the centre, which works
  // for any shape; the handle positions only choose the drag direction.
  const cornerPos = {
    nw: extremePoint(pts, cx, cy, -1, -1, eps),
    ne: extremePoint(pts, cx, cy, 1, -1, eps),
    sw: extremePoint(pts, cx, cy, -1, 1, eps),
    se: extremePoint(pts, cx, cy, 1, 1, eps),
  }
  const edgePos = {
    n: extremePoint(pts, cx, cy, 0, -1, eps),
    e: extremePoint(pts, cx, cy, 1, 0, eps),
    s: extremePoint(pts, cx, cy, 0, 1, eps),
    w: extremePoint(pts, cx, cy, -1, 0, eps),
  }
  // Pointed shapes collapse the extremes: a wide diamond's left vertex is the
  // diagonal extreme for both nw and sw and the cardinal extreme for w, so
  // three handles stack on one point. When any two of the eight land within a
  // handle's width, ray-cast the corners instead: the diagonal rays leave
  // through the middle of the sloped edges, spreading all eight out.
  const all = [...CORNERS, ...EDGES].map(t => cornerPos[t] ?? edgePos[t])
  let collide = false
  for (let i = 0; i < all.length && !collide; i++) {
    for (let j = i + 1; j < all.length; j++) {
      if (
        Math.hypot(all[i][0] - all[j][0], all[i][1] - all[j][1]) < COLLIDE_PX
      ) {
        collide = true
        break
      }
    }
  }
  if (collide) {
    for (const type of CORNERS) {
      const [dx, dy] = CORNER_DIRS[type]
      cornerPos[type] = rayExit(pts, cx, cy, dx, dy) ?? cornerPos[type]
    }
  }
  CORNERS.forEach(type =>
    place(handles[type], cornerPos[type][0], cornerPos[type][1])
  )
  EDGES.forEach(type => {
    handles[type].style.display = big ? '' : 'none'
    place(handles[type], edgePos[type][0], edgePos[type][1])
  })

  // Rotate above the top edge, link outside the right edge, pushed outward.
  const outward = (x, y) => {
    const d = norm([x - cx, y - cy, 0])
    return [x + d[0] * OUTSET, y + d[1] * OUTSET]
  }
  const [rx, ry] = outward(edgePos.n[0], edgePos.n[1])
  place(handles.rotate, rx, ry)
  const [lx, ly] = outward(edgePos.e[0], edgePos.e[1])
  place(handles.link, lx, ly)
}

// Reposition the handles for the current selection. render() calls this right
// after drawing, so the handles always sit on the frame that was just drawn.
// A separate rAF loop would run before the force layout's own loop and lag a
// frame behind, leaving the handles visibly off the node while it moves.
export const positionSelectedHandles = () => {
  if (!container) {
    return
  }
  const selected = boxes.filter(b => b.selected)
  if (getMode() === 'edit' && selected.length === 1) {
    // positionHandles also decides visibility: it hides the handles when the
    // box is too small on screen to grab around them.
    positionHandles(selected[0])
  } else {
    container.style.display = 'none'
  }
}

export const initHandles = () => {
  container = document.createElement('div')
  container.className = 'handles'
  document.body.append(container)
  TYPES.forEach(type => {
    const el = document.createElement('div')
    el.className = `handle handle-${type}`
    el.dataset.type = type
    // Action handles carry a glyph so rotate and link are told apart; resize
    // handles stay plain squares.
    if (HANDLE_ICONS[type]) {
      el.innerHTML = HANDLE_ICONS[type]
    }
    // Pointer input for the handles is owned by the gesture manager, which
    // listens on the container and dispatches by handle type.
    container.append(el)
    handles[type] = el
  })
}
