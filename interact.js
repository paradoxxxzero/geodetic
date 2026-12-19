import interact from 'interactjs'
import {
  BufferAttribute,
  BufferGeometry,
  Line,
  LineBasicMaterial,
  Vector2,
  Vector3,
} from 'three'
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
} from './actions'
import { boxes, links } from './objects'
import { curvature, curvatureRotate, surfacePoint } from './math'
import {
  camera,
  controls,
  raycaster,
  render,
  renderer,
  scene,
  toggleNavigate,
} from './render'
import { surface } from './surface'
import { record } from './history'
import { selectionColor } from './theme'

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
    if (delta) {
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
  const linkPreview = new Line(
    new BufferGeometry(),
    new LineBasicMaterial({ color: selectionColor, depthTest: false })
  )
  linkPreview.geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array(6), 3)
  )
  linkPreview.visible = false
  linkPreview.renderOrder = 3
  scene.add(linkPreview)

  const updateLinkPreview = (x, y) => {
    raycaster.setFromCamera(pointer(x, y), camera)
    const hits = raycaster.intersectObject(surface)
    const target = hits.length
      ? hits[0].point
      : new Vector3(...linkSource.center)
    const pos = linkPreview.geometry.attributes.position.array
    pos[0] = linkSource.center[0]
    pos[1] = linkSource.center[1]
    pos[2] = linkSource.center[2]
    pos[3] = target.x
    pos[4] = target.y
    pos[5] = target.z
    linkPreview.geometry.attributes.position.needsUpdate = true
    linkPreview.geometry.computeBoundingSphere()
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
  // The draggable runs with inertia, so its 'end' fires only after the slide
  // settles; complete link drags on the raw pointer release instead.
  const onLinkPointerUp = event => {
    if (linkSource) {
      finishLinkDrag(event.clientX, event.clientY)
    }
  }
  window.addEventListener('pointerup', onLinkPointerUp)
  window.addEventListener('pointercancel', onLinkPointerUp)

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
    if (controls.enabled || linkSource) {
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
      inertia: true,
      listeners: {
        start: e => {
          if (controls.enabled) {
            return
          }
          if (e.shiftKey) {
            raycaster.setFromCamera(pointer(e.x0, e.y0), camera)
            const hits = raycaster.intersectObjects(
              boxes.map(box => box.mesh),
              false
            )
            if (hits.length) {
              linkSource = boxes.find(box => box.mesh === hits[0].object)
              updateLinkPreview(e.x0, e.y0)
              return
            }
          }
          dragRecorded = false
          select(e.x0, e.y0, e.shiftKey, e.ctrlKey, true)
          render()
        },
        move: e => {
          if (controls.enabled) {
            return
          }
          // interactjs exposes x/y on trusted events; fall back to the raw
          // client coordinates so the gesture also works with synthetic ones.
          const x = e.x ?? e.clientX
          const y = e.y ?? e.clientY
          if (linkSource) {
            updateLinkPreview(x, y)
            return
          }
          if (!dragRecorded) {
            record()
            dragRecorded = true
          }
          const r = e.ctrlKey ? 0.5 : e.altKey ? 0.25 : 1
          const s = Math.min(window.innerWidth, window.innerHeight) * 0.9 * r
          rotate([-e.dx / s, -e.dy / s])
          render()
        },
      },
    })
    .on('tap', e => {
      if (e.altKey) {
        raycaster.setFromCamera(pointer(e.x, e.y), camera)
        raycaster.intersectObject(surface).forEach(({ point }) => {
          console.log(surfacePoint(point))
        })
        return
      }
      select(e.x, e.y, e.shiftKey, e.ctrlKey)
      render()
    })
    .on('doubletap', async e => {
      raycaster.setFromCamera(pointer(e.x, e.y), camera)
      const boxHits = raycaster.intersectObjects(
        boxes.map(box => box.mesh),
        false
      )
      if (boxHits.length) {
        const box = boxes.find(box => box.mesh === boxHits[0].object)
        await editBox(box)
      } else {
        const hits = raycaster.intersectObject(surface)
        if (hits.length) {
          await addBoxAt(hits[0].point)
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
          gestureScale = 1
          pendingDelta = 0
          pendingRecord = true
        },
        move: e => {
          const delta =
            (e.scale - gestureScale) * 0.5 * (1 + Math.abs(curvature))
          gestureScale = e.scale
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

    if (key === 'c') {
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
