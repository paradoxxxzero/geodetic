import interact from 'interactjs'
import { Mesh, Vector2, Vector3 } from 'three'
import { createRibbonGeometry, fillRibbon } from './ribbon'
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
import { boxes, links } from './objects'
import { curvature, curvatureRotate, surfacePoint, curvatureMove } from './math'
import {
  camera,
  controls,
  getMode,
  raycaster,
  render,
  renderer,
  scene,
  setMode,
  toggleNavigate,
} from './render'
import { record } from './history'
import { selectionColor } from './theme'
import { toggleForce, pinBoxes, unpinBoxes } from './force'

export const interactions = () => {
  const pointer = (x, y) => {
    const p = new Vector2()
    p.x = (2 * x) / window.innerWidth - 1
    p.y = 1 - (2 * y) / window.innerHeight
    return p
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
  // Screen pixels -> radians for the view-mode drag rotation.
  const ROTATE_SCALE = 0.004
  let rotateState = null

  const projectToScreen = p => {
    const v = new Vector3(...p).project(camera)
    return [
      ((v.x + 1) / 2) * window.innerWidth,
      ((1 - v.y) / 2) * window.innerHeight,
    ]
  }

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
    // Non-recursive: a box border is a child of its mesh and is not selectable.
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

  // Start in "move the diagram" mode; "c" hands control to OrbitControls.
  controls.enabled = false
  // Wheel and pinch drive curvature, so reserve them from OrbitControls.
  controls.enableZoom = false
  let dragRecorded = false
  // Box drags work in screen space: the grabbed corners are re-unprojected
  // onto the surface on every move, so the box stays under the mouse at
  // every curvature (a chart-space delta would drift when k changes the
  // chart-to-screen scale).
  let dragState = null
  let gestureScale = 1
  // Continuous gestures (wheel/pinch) fire many events per second. Coalesce
  // them into one curvature update per animation frame so the scene rebuild
  // runs at frame rate instead of event rate, and record a single undo step
  // per gesture/burst instead of one per event.
  let pendingDelta = 0
  let pendingFrame = 0
  let pendingRecord = false

  const flushCurvature = () => {
    pendingFrame = 0
    const delta = pendingDelta
    const shouldRecord = pendingRecord
    pendingDelta = 0
    pendingRecord = false
    // A gesture queued just before switching to nav must not land there: in
    // nav mode the wheel/pinch belong to the camera, not the curvature.
    if (delta && !controls.enabled) {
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
  // One segment with round caps at both ends.
  const previewGeometry = createRibbonGeometry({
    samples: 2,
    closed: false,
    fans: [0, 1],
  })
  const linkPreview = new Mesh(
    previewGeometry,
    createStrokeMaterial(selectionColor)
  )
  linkPreview.visible = false
  linkPreview.renderOrder = 3
  scene.add(linkPreview)

  const updateLinkPreview = (x, y) => {
    raycaster.setFromCamera(pointer(x, y), camera)
    const hit = surfaceAtRay(raycaster.ray)
    const target = hit ? new Vector3(...hit) : new Vector3(...linkSource.center)
    fillRibbon(
      linkPreview.geometry,
      [linkSource.center, [target.x, target.y, target.z]],
      {
        halfWidth: getLineWidth() / 2,
        closed: false,
        fanIndices: [0, 1],
      }
    )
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
  // Rubber-band selection: dragging empty space draws a screen-space
  // rectangle; on release every box whose centre projects inside is selected.
  const marquee = document.createElement('div')
  marquee.className = 'marquee'
  marquee.style.display = 'none'
  document.body.append(marquee)
  let marqueeActive = false
  let marqueeShift = false
  let marqueeStart = [0, 0]
  // Last two taps, used to validate double-clicks.
  const tapHistory = []

  const updateMarquee = (x, y) => {
    const [sx, sy] = marqueeStart
    marquee.style.left = `${Math.min(sx, x)}px`
    marquee.style.top = `${Math.min(sy, y)}px`
    marquee.style.width = `${Math.abs(x - sx)}px`
    marquee.style.height = `${Math.abs(y - sy)}px`
  }

  const finishMarquee = (x, y) => {
    marqueeActive = false
    marquee.style.display = 'none'
    const [sx, sy] = marqueeStart
    const left = Math.min(sx, x)
    const top = Math.min(sy, y)
    const right = Math.max(sx, x)
    const bottom = Math.max(sy, y)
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
      const v = new Vector3(...box.center).project(camera)
      const px = ((v.x + 1) / 2) * window.innerWidth
      const py = ((1 - v.y) / 2) * window.innerHeight
      if (px >= left && px <= right && py >= top && py <= bottom) {
        box.selected = true
      }
    })
    links.forEach(link => {
      link.selected = link.boxes.every(box => box.selected)
    })
    render()
  }

  // Complete link drags and marquee selections on the raw pointer release;
  // suppressInertia guards against stray move events arriving after release.
  let pointerIsDown = false
  let suppressInertia = false
  const onLinkPointerUp = event => {
    pointerIsDown = false
    dragState = null
    rotateState = null
    unpinBoxes()
    if (linkSource) {
      finishLinkDrag(event.clientX, event.clientY)
      return
    }
    if (marqueeActive) {
      finishMarquee(event.clientX, event.clientY)
    }
  }
  window.addEventListener('pointerup', onLinkPointerUp)
  window.addEventListener('pointercancel', onLinkPointerUp)

  // Panning: middle or right drag, or Space+drag, slides the camera in the
  // view plane (left drag is marquee selection). Nav mode (c) keeps the full
  // OrbitControls for orbit/zoom/pan.
  let spaceDown = false
  let panState = null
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
  window.addEventListener('keydown', onSpaceKey(true))
  window.addEventListener('keyup', onSpaceKey(false))
  renderer.domElement.addEventListener('contextmenu', event =>
    event.preventDefault()
  )
  renderer.domElement.addEventListener(
    'pointerdown',
    event => {
      if (controls.enabled) {
        return
      }
      if (event.button !== 1 && event.button !== 2 && !spaceDown) {
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      panState = {
        x: event.clientX,
        y: event.clientY,
        pos: camera.position.clone(),
        target: controls.target.clone(),
      }
      renderer.domElement.style.cursor = 'grabbing'
    },
    true
  )
  window.addEventListener('pointermove', event => {
    if (!panState) {
      return
    }
    const dx = event.clientX - panState.x
    const dy = event.clientY - panState.y
    const dist = panState.pos.distanceTo(panState.target)
    const wpp =
      (2 * dist * Math.tan((camera.fov / 2) * (Math.PI / 180))) /
      window.innerHeight /
      camera.zoom
    const right = new Vector3().setFromMatrixColumn(camera.matrix, 0)
    const up = new Vector3().setFromMatrixColumn(camera.matrix, 1)
    const delta = new Vector3()
      .addScaledVector(right, -dx * wpp)
      .addScaledVector(up, dy * wpp)
    camera.position.copy(panState.pos).add(delta)
    controls.target.copy(panState.target).add(delta)
    render()
  })
  const endPan = () => {
    if (!panState) {
      return
    }
    panState = null
    renderer.domElement.style.cursor = ''
  }
  window.addEventListener('pointerup', endPan)
  window.addEventListener('pointercancel', endPan)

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
    renderer.domElement.style.cursor = object ? 'pointer' : ''
    render()
  }
  renderer.domElement.addEventListener('pointermove', event => {
    if (
      controls.enabled ||
      getMode() !== 'edit' ||
      linkSource ||
      marqueeActive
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
  })

  const NUDGE = 0.03
  const nudge = (dx, dy) => {
    record()
    rotate([dx, dy])
    render()
  }

  let lastWheelAt = 0
  renderer.domElement.addEventListener(
    'wheel',
    event => {
      // In navigate mode the wheel belongs to OrbitControls (zoom).
      if (controls.enabled) {
        return
      }
      event.preventDefault()
      const now = performance.now()
      // A gap of >300ms starts a new burst, which gets its own undo step.
      const newBurst = now - lastWheelAt > 300
      lastWheelAt = now
      const step = 0.15 * (1 + Math.abs(curvature))
      queueCurvature(-Math.sign(event.deltaY) * step, newBurst)
    },
    { passive: false }
  )

  interact('#c3d')
    .draggable({
      // No inertia: the slide kept interactjs busy after release (and used to
      // rotate boxes post-gesture); drags are screen-exact now.
      inertia: false,
      listeners: {
        start: e => {
          if (controls.enabled) {
            return
          }
          pointerIsDown = true
          suppressInertia = false
          const currentMode = getMode()
          raycaster.setFromCamera(pointer(e.x0, e.y0), camera)
          const hits = raycaster.intersectObjects(
            boxes.map(box => box.mesh),
            false
          )
          // Empty-space drag is mode-specific; dragging a box always moves it.
          if (!hits.length) {
            if (currentMode === 'plane') {
              // Glide the view over the surface; the window pan handler below
              // does the actual camera translation.
              panState = {
                x: e.x0,
                y: e.y0,
                pos: camera.position.clone(),
                target: controls.target.clone(),
              }
              renderer.domElement.style.cursor = 'grabbing'
            } else if (currentMode === 'view') {
              rotateState = { last: [e.x0, e.y0], recorded: false }
            } else if (currentMode === 'edit') {
              marqueeActive = true
              suppressInertia = true
              marqueeShift = e.shiftKey
              marqueeStart = [e.x0, e.y0]
              marquee.style.display = 'block'
              updateMarquee(e.x0, e.y0)
            }
            return
          }
          if (currentMode === 'edit' && e.shiftKey) {
            linkSource = boxes.find(box => box.mesh === hits[0].object)
            suppressInertia = true
            updateLinkPreview(e.x0, e.y0)
            return
          }
          dragRecorded = false
          select(e.x0, e.y0, e.shiftKey, e.ctrlKey, true)
          const dragged = boxes.filter(box => box.selected)
          // Record the corners/centres at grab time; each move re-derives the
          // target centre by unprojection and carries the corners there with
          // the surface isometry (see curvatureMove), so the box stays rigid
          // and on the surface at every curvature.
          dragState = {
            boxes: dragged,
            points: dragged.map(box => box.points.map(point => [...point])),
            centers: dragged.map(box => [...box.center]),
            screens: dragged.map(box => projectToScreen(box.center)),
            last: [e.x0, e.y0],
            total: [0, 0],
          }
          // Hold the dragged boxes still while a force layout runs.
          pinBoxes(dragged)
          render()
        },
        move: e => {
          if (controls.enabled) {
            return
          }
          if (suppressInertia && !pointerIsDown) {
            return
          }
          // interactjs exposes x/y on trusted events; fall back to the raw
          // client coordinates so the gesture also works with synthetic ones.
          const x = e.x ?? e.clientX
          const y = e.y ?? e.clientY
          const currentMode = getMode()
          // Empty-space gestures only run while no box drag is active.
          if (!dragState) {
            if (currentMode === 'plane') {
              // The window pointermove pan handler translates the camera.
              return
            }
            if (currentMode === 'view' && rotateState) {
              const dx = e.dx ?? x - rotateState.last[0]
              const dy = e.dy ?? y - rotateState.last[1]
              rotateState.last = [x, y]
              if (!rotateState.recorded) {
                record()
                rotateState.recorded = true
              }
              rotateDiagram([-dx * ROTATE_SCALE, -dy * ROTATE_SCALE])
              render()
              return
            }
          }
          if (linkSource) {
            updateLinkPreview(x, y)
            return
          }
          if (marqueeActive) {
            updateMarquee(x, y)
            return
          }
          if (!dragState) {
            return
          }
          if (!dragRecorded) {
            record()
            dragRecorded = true
          }
          const r = e.ctrlKey ? 0.5 : e.altKey ? 0.25 : 1
          const dx = (e.dx ?? x - dragState.last[0]) * r
          const dy = (e.dy ?? y - dragState.last[1]) * r
          dragState.last = [x, y]
          dragState.total[0] += dx
          dragState.total[1] += dy
          const [tx, ty] = dragState.total
          dragState.boxes.forEach((box, i) => {
            const center = surfaceAtScreen(
              dragState.screens[i][0] + tx,
              dragState.screens[i][1] + ty
            )
            if (!center) {
              return
            }
            // Carry the recorded corners by the surface isometry that maps the
            // grab-time centre onto the target. A Euclidean 3D translation
            // would lift the corners off the quadric and deform the box; the
            // isometry keeps them on the surface and rigid. There is no
            // chart-radius clamp: the box follows the mouse at every
            // curvature instead of being capped near the disk edge.
            const target = center
            box.points = dragState.points[i].map(point =>
              curvatureMove([...point], dragState.centers[i], target)
            )
            box.center = target
            updateBox(box)
          })
          render()
        },
      },
    })
    .on('tap', e => {
      if (e.altKey) {
        raycaster.setFromCamera(pointer(e.x, e.y), camera)
        const hit = surfaceAtRay(raycaster.ray)
        if (hit) {
          console.log(surfacePoint(new Vector3(...hit)))
        }
        return
      }
      // Remember the last taps so doubletap can verify the pair was a
      // deliberate double-click on the same object.
      raycaster.setFromCamera(pointer(e.x, e.y), camera)
      const hits = raycaster.intersectObjects(
        boxes.map(box => box.mesh),
        false
      )
      tapHistory.push({
        t: performance.now(),
        x: e.x,
        y: e.y,
        box: hits.length
          ? boxes.find(box => box.mesh === hits[0].object)
          : null,
      })
      if (tapHistory.length > 2) {
        tapHistory.shift()
      }
      select(e.x, e.y, e.shiftKey, e.ctrlKey)
      render()
    })
    .on('doubletap', async e => {
      const [first, second] = tapHistory.slice(-2)
      if (
        !first ||
        !second ||
        second.t - first.t > 450 ||
        Math.hypot(first.x - second.x, first.y - second.y) > 16 ||
        first.box !== second.box
      ) {
        return
      }
      raycaster.setFromCamera(pointer(e.x, e.y), camera)
      const boxHits = raycaster.intersectObjects(
        boxes.map(box => box.mesh),
        false
      )
      if (boxHits.length) {
        const box = boxes.find(box => box.mesh === boxHits[0].object)
        await editBox(box)
      } else {
        const hit = surfaceAtRay(raycaster.ray)
        if (hit) {
          await addBoxAt(new Vector3(...hit))
        }
      }
    })
    .on('hold', e => {
      const right = e.x > window.innerWidth * 0.5
      const bottom = e.y > window.innerHeight * 0.5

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
    })
    .gesturable({
      listeners: {
        start: () => {
          // In nav mode the pinch belongs to OrbitControls (camera dolly),
          // exactly like the wheel; only the other modes drive curvature.
          if (controls.enabled) {
            return
          }
          gestureScale = 1
          pendingDelta = 0
          pendingRecord = true
        },
        move: e => {
          if (controls.enabled) {
            return
          }
          // Pinch is multiplicative, so curvature follows the log of the
          // finger-distance ratio: equal relative finger movement gives
          // equal curvature change however far apart the fingers start
          // (a linear scale delta feels sluggish once they are wide).
          // The ratio is clamped per event so a jittery frame or crossing
          // fingers cannot spike the step.
          const ratio = Math.min(2, Math.max(0.5, e.scale / gestureScale))
          const delta = Math.log(ratio) * 1.5 * (1 + Math.abs(curvature))
          gestureScale = Math.max(e.scale, 1e-3)
          queueCurvature(delta, false)
        },
        end: () => {
          if (pendingFrame) {
            cancelAnimationFrame(pendingFrame)
            pendingFrame = 0
          }
          flushCurvature()
        },
      },
    })

  addEventListener('keydown', e => {
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement
    ) {
      return
    }

    const key = e.key.toLowerCase()
    if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
      e.preventDefault()
      if (key === 'y' || e.shiftKey) {
        redoAction()
      } else {
        undoAction()
      }
      return
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      (key === 'd' || key === 'c' || key === 'v')
    ) {
      e.preventDefault()
      if (key === 'd') {
        duplicateSelected()
      } else if (key === 'c') {
        copySelected()
      } else {
        pasteClipboard()
      }
      return
    }
    if (e.ctrlKey || e.metaKey || e.altKey) {
      return
    }

    if (key === '1') {
      setMode('edit')
      return
    } else if (key === '2') {
      setMode('view')
      return
    } else if (key === '3') {
      setMode('nav')
      return
    } else if (key === '4') {
      setMode('plane')
      return
    } else if (key === 'c') {
      toggleNavigate()
    } else if (key === 'a') {
      boxes.forEach(box => {
        box.selected = true
      })
    } else if (e.code === 'Escape') {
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
      e.preventDefault()
      nudge(NUDGE, 0)
      return
    } else if (key === 'arrowright') {
      e.preventDefault()
      nudge(-NUDGE, 0)
      return
    } else if (key === 'arrowup') {
      e.preventDefault()
      nudge(0, NUDGE)
      return
    } else if (key === 'arrowdown') {
      e.preventDefault()
      nudge(0, -NUDGE)
      return
    } else if (key === '[') {
      scaleSelected(1 / 1.2)
      return
    } else if (key === ']') {
      scaleSelected(1.2)
      return
    } else if (e.code === 'Delete' || e.code === 'Backspace') {
      deleteSelected()
      return
    } else {
      return
    }
    render()
  })
}
