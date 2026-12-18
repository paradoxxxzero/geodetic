import interact from 'interactjs'
import { Vector2 } from 'three'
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
} from './actions'
import { boxes, links } from './objects'
import { curvature, curvatureRotate, surfacePoint } from './math'
import { camera, controls, raycaster, render, renderer } from './render'
import { surface } from './surface'
import { record } from './history'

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

  renderer.domElement.addEventListener(
    'wheel',
    event => {
      event.preventDefault()
      const step = 0.15 * (1 + Math.abs(curvature))
      changeCurvature(-Math.sign(event.deltaY) * step)
    },
    { passive: false }
  )

  interact('#c3d')
    .draggable({
      inertia: true,
      listeners: {
        start: e => {
          dragRecorded = false
          select(e.x0, e.y0, e.shiftKey, e.ctrlKey, true)
          render()
        },
        move: e => {
          const r = e.ctrlKey ? 0.5 : e.altKey ? 0.25 : 1
          if (!controls.enabled) {
            if (!dragRecorded) {
              record()
              dragRecorded = true
            }
            const s = Math.min(window.innerWidth, window.innerHeight) * 0.9 * r
            rotate([-e.dx / s, -e.dy / s])
            render()
          }
        },
        end: () => {},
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
          controls.enabled = !controls.enabled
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
        },
        move: e => {
          const delta =
            (e.scale - gestureScale) * 0.5 * (1 + Math.abs(curvature))
          gestureScale = e.scale
          changeCurvature(delta)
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
    if (e.ctrlKey || e.metaKey || e.altKey) {
      return
    }

    if (key === 'c') {
      controls.enabled = !controls.enabled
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
    } else if (e.code === 'Delete' || e.code === 'Backspace') {
      deleteSelected()
      return
    } else {
      return
    }
    render()
  })
}
