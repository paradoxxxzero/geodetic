// Single gesture manager for the whole app. Every pointer, wheel and key event
// flows through the state machine below, which dispatches to the right action:
// move / marquee / link / rotate-diagram / pan / curvature / orbit / handle
// drag. It replaces the interact.js dependency and the per-subsystem listeners
// (handles.js and OrbitControls no longer attach their own). Built on the
// Pointer Events API with pointer capture and touch-action:none, so mouse,
// touch and pen share one code path and desktop and mobile behave identically.
import { Mesh } from './gl/mesh'
import { gl, canvas } from './gl/renderer'
import { v3copy, v3add, v3scale, v3distance } from './gl/math'
import { createRibbon, fillRibbon } from './ribbon'
import { createStrokeMaterial, getLineWidth } from './lines'
import {
  addBoxAt,
  editBox,
  deleteSelected,
  linkSelected,
  unlinkSelected,
  resetOrientation,
  cycleCurvature,
  toggleGrid,
  toggleSurface,
  toggleFogView,
  undoAction,
  redoAction,
  changeCurvature,
  connectBoxes,
  duplicateSelected,
  copySelected,
  pasteClipboard,
  scaleSelected,
  surfaceAtRay,
  surfaceAtScreen,
} from './actions'
import { updateBox } from './box'
import { resolveOverlaps } from './collision'
import { boxes, links } from './objects'
import { curvature, curvatureRotate, curvatureMove } from './math'
import {
  camera,
  controls,
  getMode,
  raycaster,
  render,
  scene,
  setMode,
  toggleNavigate,
} from './render'
import { record } from './history'
import { selectionColor } from './theme'
import { toggleForce, pinBoxes, unpinBoxes } from './force'
import { beginHandleDrag, moveHandleDrag, endHandleDrag } from './handles'

// Gesture recognition thresholds (screen pixels / milliseconds).
const DRAG_SLOP = 6 // movement beyond this turns a press into a drag
const TAP_TIME = 350 // a press released within this is a tap
const HOLD_TIME = 550 // a press held this long without moving is a hold
const DOUBLE_TAP_TIME = 450
const DOUBLE_TAP_DIST = 16

export const initGestures = () => {
  // Screen pixels -> NDC in [-1, 1] for the raycaster.
  const pointer = (x, y) => [
    (2 * x) / window.innerWidth - 1,
    1 - (2 * y) / window.innerHeight,
  ]

  const projectToScreen = p => {
    const v = camera.project(p)
    return [
      ((v[0] + 1) / 2) * window.innerWidth,
      ((1 - v[1]) / 2) * window.innerHeight,
    ]
  }

  const rotate = d => {
    const all = boxes.every(box => !box.selected)
    boxes.forEach(({ points, center, selected }) => {
      if (all || selected) {
        points.forEach(point => curvatureRotate(point, d))
        curvatureRotate(center, d)
      }
    })
  }

  // View mode: rotate the whole diagram in its plane (selection ignored).
  const rotateDiagram = d => {
    boxes.forEach(({ points, center }) => {
      points.forEach(point => curvatureRotate(point, d))
      curvatureRotate(center, d)
    })
  }
  const ROTATE_SCALE = 0.004

  const select = (x, y, shiftKey, ctrlKey, noUnselect) => {
    const selected = [...boxes, ...links].filter(object => object.selected)
    if (!shiftKey && !ctrlKey && (!noUnselect || selected.length === 1)) {
      selected.forEach(object => {
        object.selected = false
      })
    }
    if (selected.length > 1 && !(shiftKey || ctrlKey) && noUnselect) {
      return
    }
    raycaster.setFromCamera(pointer(x, y), camera)
    const boxHits = raycaster.intersectObjects(
      boxes.map(box => box.mesh),
      false
    )
    if (boxHits.length) {
      const box = boxes.find(box => box.mesh === boxHits[0].object)
      box.selected = ctrlKey ? !box.selected : true
      return
    }
    const linkHits = raycaster.intersectObjects(
      links.map(link => link.line),
      false
    )
    if (linkHits.length) {
      const link = links.find(link => link.line === linkHits[0].object)
      link.selected = ctrlKey ? !link.selected : true
    }
  }

  // Continuous gestures (wheel/pinch) fire many events per second. Coalesce
  // them into one curvature update per animation frame and record a single
  // undo step per gesture/burst.
  let pendingDelta = 0
  let pendingFrame = 0
  let pendingRecord = false
  const flushCurvature = () => {
    pendingFrame = 0
    const delta = pendingDelta
    const shouldRecord = pendingRecord
    pendingDelta = 0
    pendingRecord = false
    if (delta && getMode() !== 'nav') {
      changeCurvature(delta, shouldRecord)
    }
  }
  const queueCurvature = (delta, recordNow) => {
    if (recordNow) {
      pendingRecord = true
    }
    pendingDelta += delta
    if (!pendingFrame) {
      pendingFrame = requestAnimationFrame(flushCurvature)
    }
  }

  // Shift+drag from a box draws a preview and links on release.
  let linkSource = null
  const previewGeometry = createRibbon({
    samples: 2,
    closed: false,
    fans: [0, 1],
  })
  const linkPreview = new Mesh(gl, previewGeometry)
  linkPreview.material = createStrokeMaterial(selectionColor)
  linkPreview.visible = false
  linkPreview.renderOrder = 3
  scene.add(linkPreview)

  const updateLinkPreview = (x, y) => {
    raycaster.setFromCamera(pointer(x, y), camera)
    const hit = surfaceAtRay(raycaster.ray)
    const target = hit ?? linkSource.center
    fillRibbon(linkPreview, [linkSource.center, target], {
      halfWidth: getLineWidth() / 2,
      closed: false,
      fanIndices: [0, 1],
    })
    linkPreview.visible = true
    render()
  }

  const finishLinkDrag = (x, y) => {
    raycaster.setFromCamera(pointer(x, y), camera)
    const hits = raycaster.intersectObjects(
      boxes.map(box => box.mesh),
      false
    )
    const target = hits.length
      ? boxes.find(box => box.mesh === hits[0].object)
      : null
    linkPreview.visible = false
    const source = linkSource
    linkSource = null
    if (target && target !== source) {
      connectBoxes(source, target)
    } else {
      render()
    }
  }

  // Rubber-band selection: dragging empty space draws a screen-space rectangle.
  const marquee = document.createElement('div')
  marquee.className = 'marquee'
  marquee.style.display = 'none'
  document.body.append(marquee)
  let marqueeStart = [0, 0]
  let marqueeShift = false

  const updateMarquee = (x, y) => {
    marquee.style.left = `${Math.min(marqueeStart[0], x)}px`
    marquee.style.top = `${Math.min(marqueeStart[1], y)}px`
    marquee.style.width = `${Math.abs(x - marqueeStart[0])}px`
    marquee.style.height = `${Math.abs(y - marqueeStart[1])}px`
  }

  const finishMarquee = (x, y) => {
    marquee.style.display = 'none'
    const left = Math.min(marqueeStart[0], x)
    const top = Math.min(marqueeStart[1], y)
    const right = Math.max(marqueeStart[0], x)
    const bottom = Math.max(marqueeStart[1], y)
    if (!marqueeShift) {
      boxes.forEach(box => {
        box.selected = false
      })
      links.forEach(link => {
        link.selected = false
      })
    }
    if (right - left < 4 && bottom - top < 4) {
      // A click rather than a drag: the tap handler already dealt with it.
      render()
      return
    }
    boxes.forEach(box => {
      const v = camera.project(box.center)
      const px = ((v[0] + 1) / 2) * window.innerWidth
      const py = ((1 - v[1]) / 2) * window.innerHeight
      if (px >= left && px <= right && py >= top && py <= bottom) {
        box.selected = true
      }
    })
    links.forEach(link => {
      link.selected = link.boxes.every(box => box.selected)
    })
    render()
  }

  // Hover highlight + cursor feedback.
  let hovered = null
  const setHover = object => {
    if (hovered === object) {
      return
    }
    hovered = object
    boxes.forEach(box => {
      box.hovered = box === object
    })
    links.forEach(link => {
      link.hovered = link === object
    })
    canvas.style.cursor = object ? 'pointer' : ''
    render()
  }

  // ---- Gesture state ----------------------------------------------------
  // pointers: live pointer ids -> last position. active: the current gesture.
  const pointers = new Map()
  let active = null // { kind, ... } | null
  let spaceDown = false
  let panState = null
  // Tap / hold bookkeeping for the press that started `active`.
  let downInfo = null // { x, y, t, box }
  let holdTimer = 0
  let holdFired = false
  let moved = false
  const tapHistory = []

  const pinchDistance = () => {
    const [a, b] = [...pointers.values()]
    return Math.hypot(a.x - b.x, a.y - b.y)
  }

  const clearPress = () => {
    if (holdTimer) {
      clearTimeout(holdTimer)
      holdTimer = 0
    }
    downInfo = null
    holdFired = false
    moved = false
  }

  const endActive = event => {
    if (!active) {
      return
    }
    const kind = active.kind
    if (kind === 'handle') {
      endHandleDrag(event)
    } else if (kind === 'pan') {
      panState = null
      canvas.style.cursor = ''
    } else if (kind === 'box') {
      unpinBoxes()
      // The drop may have left boxes on top of each other: spread them.
      resolveOverlaps()
    } else if (kind === 'marquee') {
      finishMarquee(event.clientX, event.clientY)
    } else if (kind === 'link') {
      finishLinkDrag(event.clientX, event.clientY)
    }
    active = null
  }

  const onPointerDown = event => {
    const handleEl = event.target.closest?.('.handle')
    if (handleEl) {
      // Transform handle: hand the whole gesture to the handle dragger.
      active = { kind: 'handle', type: handleEl.dataset.type }
      try {
        handleEl.setPointerCapture(event.pointerId)
      } catch {
        // best-effort
      }
      beginHandleDrag(handleEl.dataset.type, event)
      event.preventDefault()
      return
    }
    if (event.target !== canvas) {
      return
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    // Middle / right button or Space+drag pans in every mode.
    if (event.button === 1 || event.button === 2 || spaceDown) {
      active = { kind: 'pan' }
      panState = {
        x: event.clientX,
        y: event.clientY,
        pos: v3copy(camera.position),
        target: v3copy(controls.target),
      }
      canvas.style.cursor = 'grabbing'
      try {
        canvas.setPointerCapture(event.pointerId)
      } catch {
        // best-effort
      }
      event.preventDefault()
      return
    }
    // A second finger cancels any single-pointer gesture and starts a pinch.
    if (pointers.size >= 2) {
      endActive(event)
      clearPress()
      active = { kind: 'pinch', dist: pinchDistance() }
      return
    }
    try {
      canvas.setPointerCapture(event.pointerId)
    } catch {
      // best-effort
    }
    const mode = getMode()
    if (mode === 'nav') {
      active = { kind: 'orbit', last: [event.clientX, event.clientY] }
      return
    }
    raycaster.setFromCamera(pointer(event.clientX, event.clientY), camera)
    const boxHits = raycaster.intersectObjects(
      boxes.map(box => box.mesh),
      false
    )
    if (boxHits.length) {
      const box = boxes.find(box => box.mesh === boxHits[0].object)
      if (mode === 'edit' && event.shiftKey) {
        linkSource = box
        active = { kind: 'link' }
        updateLinkPreview(event.clientX, event.clientY)
        return
      }
      select(event.clientX, event.clientY, event.shiftKey, event.ctrlKey, true)
      const dragged = boxes.filter(box => box.selected)
      active = {
        kind: 'box',
        boxes: dragged,
        points: dragged.map(b => b.points.map(p => [...p])),
        centers: dragged.map(b => [...b.center]),
        screens: dragged.map(b => projectToScreen(b.center)),
        last: [event.clientX, event.clientY],
        total: [0, 0],
        recorded: false,
      }
      pinBoxes(dragged)
      render()
    } else if (mode === 'view') {
      active = {
        kind: 'rotate',
        last: [event.clientX, event.clientY],
        recorded: false,
      }
    } else {
      active = { kind: 'marquee' }
      marqueeShift = event.shiftKey
      marqueeStart = [event.clientX, event.clientY]
      marquee.style.display = 'block'
      updateMarquee(event.clientX, event.clientY)
    }
    // Arm tap / hold detection for a plain left press on the canvas.
    downInfo = {
      x: event.clientX,
      y: event.clientY,
      t: performance.now(),
      box: boxHits.length
        ? boxes.find(box => box.mesh === boxHits[0].object)
        : null,
    }
    holdFired = false
    moved = false
    holdTimer = setTimeout(() => {
      if (downInfo && !moved) {
        holdFired = true
        const right = downInfo.x > window.innerWidth * 0.5
        const bottom = downInfo.y > window.innerHeight * 0.5
        if (bottom) {
          if (right) {
            cycleCurvature()
          } else {
            toggleNavigate()
          }
        } else if (right) {
          toggleGrid()
        } else {
          toggleSurface()
        }
        render()
      }
    }, HOLD_TIME)
  }

  const onPointerMove = event => {
    if (pointers.has(event.pointerId)) {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    }
    if (active) {
      if (moved === false && downInfo) {
        const dx = event.clientX - downInfo.x
        const dy = event.clientY - downInfo.y
        if (Math.hypot(dx, dy) > DRAG_SLOP) {
          moved = true
          if (holdTimer) {
            clearTimeout(holdTimer)
            holdTimer = 0
          }
        }
      }
      const kind = active.kind
      if (kind === 'pinch') {
        if (pointers.size >= 2) {
          const d = pinchDistance()
          if (active.dist && d > 1e-3) {
            if (getMode() === 'nav') {
              // Spreading dollies in, contracting out (multiplicative).
              controls.dolly(active.dist / d)
              controls.update()
            } else {
              // Pinch is multiplicative, so curvature follows the log of the
              // finger-distance ratio, clamped per event against jitter.
              const ratio = Math.min(2, Math.max(0.5, d / active.dist))
              const delta = Math.log(ratio) * 1.5 * (1 + Math.abs(curvature))
              queueCurvature(delta, false)
            }
            active.dist = d
          }
        }
        return
      }
      if (kind === 'handle') {
        moveHandleDrag(event)
        return
      }
      if (kind === 'pan' && panState) {
        const dx = event.clientX - panState.x
        const dy = event.clientY - panState.y
        const dist = v3distance(panState.pos, panState.target)
        const wpp =
          (2 * dist * Math.tan((camera.fov / 2) * (Math.PI / 180))) /
          window.innerHeight /
          camera.zoom
        const delta = v3add(
          v3scale(camera.right, -dx * wpp),
          v3scale(camera.upVec, dy * wpp)
        )
        camera.position = v3add(panState.pos, delta)
        controls.target = v3add(panState.target, delta)
        camera.updateMatrices()
        render()
        return
      }
      if (kind === 'orbit') {
        const dx = event.clientX - active.last[0]
        const dy = event.clientY - active.last[1]
        active.last = [event.clientX, event.clientY]
        controls.rotate(dx, dy)
        controls.update()
        return
      }
      if (kind === 'box') {
        if (!active.recorded) {
          record()
          active.recorded = true
        }
        const r = event.ctrlKey ? 0.5 : event.altKey ? 0.25 : 1
        const dx = (event.clientX - active.last[0]) * r
        const dy = (event.clientY - active.last[1]) * r
        active.last = [event.clientX, event.clientY]
        active.total[0] += dx
        active.total[1] += dy
        const [tx, ty] = active.total
        active.boxes.forEach((box, i) => {
          const center = surfaceAtScreen(
            active.screens[i][0] + tx,
            active.screens[i][1] + ty
          )
          if (!center) {
            return
          }
          box.points = active.points[i].map(point =>
            curvatureMove([...point], active.centers[i], center)
          )
          box.center = center
          updateBox(box)
        })
        render()
        return
      }
      if (kind === 'marquee') {
        updateMarquee(event.clientX, event.clientY)
        return
      }
      if (kind === 'link') {
        updateLinkPreview(event.clientX, event.clientY)
        return
      }
      if (kind === 'rotate') {
        const dx = event.clientX - active.last[0]
        const dy = event.clientY - active.last[1]
        active.last = [event.clientX, event.clientY]
        if (!active.recorded) {
          record()
          active.recorded = true
        }
        rotateDiagram([-dx * ROTATE_SCALE, -dy * ROTATE_SCALE])
        render()
        return
      }
      return
    }
    // No active gesture: hover highlight (edit mode, over the canvas only).
    if (
      getMode() !== 'edit' ||
      event.target !== canvas ||
      linkSource ||
      marquee.style.display !== 'none'
    ) {
      return
    }
    raycaster.setFromCamera(pointer(event.clientX, event.clientY), camera)
    const boxHits = raycaster.intersectObjects(
      boxes.map(box => box.mesh),
      false
    )
    let next = boxHits.length
      ? boxes.find(box => box.mesh === boxHits[0].object)
      : null
    if (!next) {
      const linkHits = raycaster.intersectObjects(
        links.map(link => link.line),
        false
      )
      next = linkHits.length
        ? links.find(link => link.line === linkHits[0].object)
        : null
    }
    setHover(next)
  }

  const onPointerUp = event => {
    pointers.delete(event.pointerId)
    if (active && active.kind === 'pinch') {
      if (pointers.size < 2) {
        active = null
      }
      return
    }
    const wasTap =
      active &&
      !moved &&
      !holdFired &&
      downInfo &&
      performance.now() - downInfo.t < TAP_TIME
    const tapBox = downInfo ? downInfo.box : null
    endActive(event)
    clearPress()
    if (wasTap) {
      tapHistory.push({
        t: performance.now(),
        x: event.clientX,
        y: event.clientY,
        box: tapBox,
      })
      if (tapHistory.length > 2) {
        tapHistory.shift()
      }
      const [first, second] = tapHistory.slice(-2)
      if (
        first &&
        second &&
        second.t - first.t < DOUBLE_TAP_TIME &&
        Math.hypot(first.x - second.x, first.y - second.y) < DOUBLE_TAP_DIST &&
        first.box === second.box
      ) {
        tapHistory.length = 0
        if (first.box) {
          editBox(first.box)
        } else {
          raycaster.setFromCamera(pointer(event.clientX, event.clientY), camera)
          const hit = surfaceAtRay(raycaster.ray)
          if (hit) {
            addBoxAt(hit)
          }
        }
        render()
        return
      }
      select(event.clientX, event.clientY, event.shiftKey, event.ctrlKey)
      render()
    }
  }

  // Wheel: curvature in edit/view, camera dolly in nav.
  let lastWheelAt = 0
  const onWheel = event => {
    if (getMode() === 'nav') {
      // Nav zoom is handled by OrbitControls' own wheel? No: we own the wheel.
      event.preventDefault()
      controls.dolly(event.deltaY > 0 ? 1 / 0.95 : 0.95)
      controls.update()
      return
    }
    event.preventDefault()
    const now = performance.now()
    const newBurst = now - lastWheelAt > 300
    lastWheelAt = now
    const step = 0.15 * (1 + Math.abs(curvature))
    queueCurvature(-Math.sign(event.deltaY) * step, newBurst)
  }

  // Panning via Space is tracked globally; ignore it while typing.
  const onSpaceKey = down => event => {
    if (event.code !== 'Space') {
      return
    }
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement
    ) {
      return
    }
    spaceDown = down
    if (down) {
      event.preventDefault()
    }
  }

  const NUDGE = 0.03
  const nudge = (dx, dy) => {
    record()
    rotate([dx, dy])
    render()
  }

  const onKeyDown = event => {
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement
    ) {
      return
    }
    const key = event.key.toLowerCase()
    if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
      event.preventDefault()
      if (key === 'y' || event.shiftKey) {
        redoAction()
      } else {
        undoAction()
      }
      return
    }
    if (
      (event.ctrlKey || event.metaKey) &&
      (key === 'd' || key === 'c' || key === 'v')
    ) {
      event.preventDefault()
      if (key === 'd') {
        duplicateSelected()
      } else if (key === 'c') {
        copySelected()
      } else {
        pasteClipboard()
      }
      return
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return
    }
    if (key === '1') {
      setMode('view')
      return
    } else if (key === '2') {
      setMode('edit')
      return
    } else if (key === '3') {
      setMode('nav')
      return
    } else if (key === 'c') {
      toggleNavigate()
    } else if (key === 'a') {
      boxes.forEach(box => {
        box.selected = true
      })
    } else if (event.code === 'Escape') {
      boxes.forEach(box => {
        box.selected = false
      })
      links.forEach(link => {
        link.selected = false
      })
    } else if (key === 'l') {
      linkSelected()
      return
    } else if (key === 'u') {
      unlinkSelected()
      return
    } else if (key === 'r') {
      resetOrientation()
      return
    } else if (key === 'v') {
      cycleCurvature()
      return
    } else if (key === 'g') {
      toggleGrid()
    } else if (key === 's') {
      toggleSurface()
    } else if (key === 'f') {
      toggleFogView()
    } else if (key === 'o') {
      toggleForce()
      return
    } else if (key === 'arrowleft') {
      event.preventDefault()
      nudge(NUDGE, 0)
      return
    } else if (key === 'arrowright') {
      event.preventDefault()
      nudge(-NUDGE, 0)
      return
    } else if (key === 'arrowup') {
      event.preventDefault()
      nudge(0, NUDGE)
      return
    } else if (key === 'arrowdown') {
      event.preventDefault()
      nudge(0, -NUDGE)
      return
    } else if (key === '[') {
      scaleSelected(1 / 1.2)
      return
    } else if (key === ']') {
      scaleSelected(1.2)
      return
    } else if (event.code === 'Delete' || event.code === 'Backspace') {
      deleteSelected()
      return
    } else {
      return
    }
    render()
  }

  canvas.addEventListener('pointerdown', onPointerDown)
  const handlesContainer = document.querySelector('.handles')
  if (handlesContainer) {
    handlesContainer.addEventListener('pointerdown', onPointerDown)
  }
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerUp)
  canvas.addEventListener('wheel', onWheel, { passive: false })
  canvas.addEventListener('contextmenu', event => event.preventDefault())
  window.addEventListener('keydown', onSpaceKey(true))
  window.addEventListener('keyup', onSpaceKey(false))
  window.addEventListener('keydown', onKeyDown)
}
