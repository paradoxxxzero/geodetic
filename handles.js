// On-canvas transform handles for the single selected box in edit mode:
// corner/edge resize (free 2-axis), a rotate handle and a link handle.
// Handles are DOM overlays positioned by projecting the box's geodesic
// corners each frame; dragging them edits the box in its local tangent frame.
import { Vector3 } from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry'
import { createLineMaterial } from './lines'
import { boxes } from './objects'
import { camera, getMode, raycaster, render, scene } from './render'
import { connectBoxes, surfaceAtScreen } from './actions'
import { record } from './history'
import { updateBox } from './box'
import { normalize } from './math'
import { surface } from './surface'
import { selectionColor } from './theme'

const CORNERS = ['nw', 'ne', 'se', 'sw']
const EDGES = ['n', 'e', 's', 'w']
const TYPES = [...CORNERS, ...EDGES, 'rotate', 'link']
const MIN_SIZE = 0.05
const MAX_SIZE = 20
const EDGE_MIN_PX = 90 // show edge handles only when the box is big on screen
const OUTSET = 26 // px the rotate/link handles sit outside the box

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s]
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const norm = a => {
  const n = Math.hypot(a[0], a[1], a[2])
  return n > 1e-12 ? mul(a, 1 / n) : [1, 0, 0]
}

const project = p => {
  const v = new Vector3(p[0], p[1], p[2]).project(camera)
  return [
    ((v.x + 1) / 2) * window.innerWidth,
    ((1 - v.y) / 2) * window.innerHeight,
  ]
}

// Local tangent frame (centre + width/height axes) from the corner points.
const frame = (points, center) => ({
  c: center,
  u: norm(sub(points[1], points[0])),
  v: norm(sub(points[2], points[1])),
})

const resizeFrom = (orig, f, sx, sy) =>
  orig.map(p => {
    const off = sub(p, f.c)
    const du = dot3(off, f.u)
    const dv = dot3(off, f.v)
    return normalize(add(f.c, add(mul(f.u, du * sx), mul(f.v, dv * sy))))
  })

let container = null
const handles = {}
let drag = null
let preview = null

const ensurePreview = () => {
  if (preview) {
    return preview
  }
  // One segment: the interleaved (start, end) buffer is exactly the six
  // floats updatePreview() writes.
  const geometry = new LineGeometry()
  geometry.setPositions(new Float32Array(6))
  preview = new Line2(
    geometry,
    createLineMaterial(selectionColor, { transparent: true, depthTest: false })
  )
  preview.visible = false
  preview.renderOrder = 3
  scene.add(preview)
  return preview
}

const updatePreview = (from, x, y) => {
  const line = ensurePreview()
  const p = new Vector3(
    (2 * x) / window.innerWidth - 1,
    1 - (2 * y) / window.innerHeight
  )
  raycaster.setFromCamera(p, camera)
  const hit = raycaster.intersectObject(surface)
  const target = hit.length ? hit[0].point : new Vector3(...from)
  const pos = line.geometry.attributes.instanceStart.data.array
  pos[0] = from[0]
  pos[1] = from[1]
  pos[2] = from[2]
  pos[3] = target.x
  pos[4] = target.y
  pos[5] = target.z
  line.geometry.attributes.instanceStart.data.needsUpdate = true
  line.geometry.computeBoundingBox()
  line.geometry.computeBoundingSphere()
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

const startDrag = (event, type) => {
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
  const f = frame(orig, box.center)
  const [cx, cy] = project(box.center)
  const [hx, hy] = [handles[type].offsetLeft, handles[type].offsetTop]
  const axes = handleAxes(type)
  drag = {
    type,
    box,
    orig,
    f,
    origW: box.width,
    origH: box.height,
    start: [event.clientX, event.clientY],
    // Rotate works in screen space: the projected centre and corners are the
    // reference the pointer angle is measured against, so the box turns with
    // the drag regardless of where it sits on the curved surface.
    screenCenter: [cx, cy],
    screenCorners: orig.map(project),
    lastScreenAngle: Math.atan2(event.clientY - cy, event.clientX - cx),
    totalScreenAngle: 0,
    signX: hx >= cx ? 1 : -1,
    signY: hy >= cy ? 1 : -1,
    axes,
  }
  if (type !== 'link') {
    record()
  }
  if (type === 'link') {
    updatePreview(box.center, event.clientX, event.clientY)
  }
  window.addEventListener('pointermove', onDragMove)
  window.addEventListener('pointerup', onDragEnd)
}

const onDragMove = event => {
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
    // Spin the grab-time corners about the projected centre in screen space,
    // then drop each back onto the surface. Doing the turn on screen (rather
    // than in the surface tangent frame) is what makes the box track the drag
    // at any position and curvature.
    const cos = Math.cos(drag.totalScreenAngle)
    const sin = Math.sin(drag.totalScreenAngle)
    const points = []
    let ok = true
    for (const [ox, oy] of drag.screenCorners) {
      const rx = ox - cx
      const ry = oy - cy
      const point = surfaceAtScreen(
        cx + rx * cos - ry * sin,
        cy + rx * sin + ry * cos
      )
      if (!point) {
        ok = false
        break
      }
      points.push([point.x, point.y, point.z])
    }
    if (ok) {
      box.points = points
      updateBox(box)
      render()
    }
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
  box.points = resizeFrom(
    drag.orig,
    drag.f,
    newW / drag.origW,
    newH / drag.origH
  )
  box.width = newW
  box.height = newH
  updateBox(box)
  render()
}

const onDragEnd = event => {
  if (!drag) {
    return
  }
  const { type, box } = drag
  if (type === 'link') {
    const p = new Vector3(
      (2 * event.clientX) / window.innerWidth - 1,
      1 - (2 * event.clientY) / window.innerHeight
    )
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
  drag = null
  window.removeEventListener('pointermove', onDragMove)
  window.removeEventListener('pointerup', onDragEnd)
}

const place = (el, x, y) => {
  el.style.left = `${x}px`
  el.style.top = `${y}px`
}

const positionHandles = box => {
  const corners = box.points.map(project)
  const [cx, cy] = project(box.center)
  const minX = Math.min(...corners.map(p => p[0]))
  const maxX = Math.max(...corners.map(p => p[0]))
  const minY = Math.min(...corners.map(p => p[1]))
  const maxY = Math.max(...corners.map(p => p[1]))
  const big = Math.min(maxX - minX, maxY - minY) > EDGE_MIN_PX

  // Corner handles at the four projected corners (point order nw,ne,se,sw is
  // not guaranteed, so sort by screen position).
  const ordered = [...corners].sort((a, b) => a[1] - b[1] || a[0] - b[0])
  const top = ordered.slice(0, 2).sort((a, b) => a[0] - b[0])
  const bottom = ordered.slice(2).sort((a, b) => a[0] - b[0])
  const cornerPos = { nw: top[0], ne: top[1], sw: bottom[0], se: bottom[1] }
  CORNERS.forEach(type =>
    place(handles[type], cornerPos[type][0], cornerPos[type][1])
  )

  // Edge midpoints (average of adjacent corners) for the 4 edge handles.
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const edgePos = {
    n: mid(top[0], top[1]),
    s: mid(bottom[0], bottom[1]),
    w: mid(top[0], bottom[0]),
    e: mid(top[1], bottom[1]),
  }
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

const tick = () => {
  const selected = boxes.filter(b => b.selected)
  const show = getMode() === 'edit' && selected.length === 1
  container.style.display = show ? 'block' : 'none'
  if (show) {
    positionHandles(selected[0])
  }
  requestAnimationFrame(tick)
}

export const initHandles = () => {
  container = document.createElement('div')
  container.className = 'handles'
  document.body.append(container)
  TYPES.forEach(type => {
    const el = document.createElement('div')
    el.className = `handle handle-${type}`
    el.dataset.type = type
    el.addEventListener('pointerdown', e => startDrag(e, type))
    container.append(el)
    handles[type] = el
  })
  requestAnimationFrame(tick)
}
