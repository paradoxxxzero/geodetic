// Camera and an OrbitControls-equivalent (orbit / pan / dolly) replacing the
// Three.js PerspectiveCamera + OrbitControls pair. The view/projection matrices
// and the camera world basis (right/up columns, used for panning and the plane
// gesture) live here.

import {
  v3,
  v3add,
  v3sub,
  v3scale,
  v3length,
  m4lookAt,
  m4perspective,
  m4multiply,
  m4invert,
  m4column,
  project,
} from './math'

const DEG2RAD = Math.PI / 180
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

// Rodrigues rotation of `v` about a unit `axis` by `a`. Used by the trackball
// orbit so rotation is expressed as vector rotations instead of Euler angles,
// which removes the pole singularity (gimbal lock) of a theta/phi scheme.
const rotAxis = (v, axis, a) => {
  const c = Math.cos(a)
  const s = Math.sin(a)
  const [x, y, z] = axis
  const d = v[0] * x + v[1] * y + v[2] * z
  const cx = v[1] * z - v[2] * y
  const cy = v[2] * x - v[0] * z
  const cz = v[0] * y - v[1] * x
  return [
    v[0] * c + cx * s + x * d * (1 - c),
    v[1] * c + cy * s + y * d * (1 - c),
    v[2] * c + cz * s + z * d * (1 - c),
  ]
}

// Yaw about the world up axis (0,1,0).
const rotY = (v, a) => {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]
}

export class Camera {
  constructor(fov, aspect, near, far) {
    this.fov = fov
    this.aspect = aspect
    this.near = near
    this.far = far
    this.zoom = 1
    this.position = v3(0, 0, -0.99)
    this.up = v3(0, 1, 0)
    this.target = v3(0, 0, 0)
    this.updateMatrices()
  }

  updateMatrices() {
    this.view = m4lookAt(this.position, this.target, this.up)
    this.projection = m4perspective(
      this.fov * DEG2RAD,
      this.aspect,
      this.near,
      this.far,
      this.zoom
    )
    this.viewProj = m4multiply(this.projection, this.view)
    this.invViewProj = m4invert(this.viewProj)
    // World-space basis columns (camera right / up) for panning gestures.
    const invView = m4invert(this.view)
    this.right = m4column(invView, 0)
    this.upVec = m4column(invView, 1)
  }

  // World point -> NDC in [-1, 1].
  project(point) {
    return project(this.viewProj, point)
  }

  // World point -> CSS pixel coordinates.
  screenOf(point, width, height) {
    const ndc = this.project(point)
    return [((ndc[0] + 1) / 2) * width, ((1 - ndc[1]) / 2) * height]
  }
}

export class OrbitControls {
  constructor(camera, dom) {
    this.camera = camera
    this.dom = dom
    this.enabled = true
    this.enableZoom = true
    this.minDistance = 0
    this.maxDistance = 100
    this.minPolarAngle = 0
    this.maxPolarAngle = Math.PI
    this.target = v3(0, 0, 0)
    this.rotateSpeed = 1
    this.zoomSpeed = 1
    this._sphericalDelta = { theta: 0, phi: 0 }
    this._scale = 1
    this._changeListeners = []
    this._drag = null
    // Active pointers for multi-touch: one drives rotate/pan, two drive pinch.
    this._pointers = new Map()
    this._pinchDist = null
    this._attach()
  }

  addEventListener(type, listener) {
    if (type === 'change') {
      this._changeListeners.push(listener)
    }
  }

  _emitChange() {
    this._changeListeners.forEach(listener => listener())
  }

  _attach() {
    const dom = this.dom
    const pinchDistance = () => {
      const [a, b] = [...this._pointers.values()]
      return Math.hypot(a.x - b.x, a.y - b.y)
    }
    this._onDown = event => {
      if (!this.enabled) {
        return
      }
      // Best-effort capture (a synthetic pointer has no active pointer to grab).
      try {
        dom.setPointerCapture(event.pointerId)
      } catch {
        // ignore
      }
      this._pointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      })
      if (this._pointers.size === 2) {
        // A second finger cancels the single-pointer drag and starts a pinch.
        this._drag = null
        this._pinchDist = pinchDistance()
      } else {
        this._drag = {
          x: event.clientX,
          y: event.clientY,
          button: event.button,
        }
      }
    }
    this._onMove = event => {
      if (!this.enabled || !this._pointers.has(event.pointerId)) {
        return
      }
      this._pointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      })
      if (this._pointers.size >= 2) {
        // Pinch: spreading dollies in, contracting out (multiplicative).
        if (!this.enableZoom) {
          return
        }
        const d = pinchDistance()
        if (this._pinchDist && d > 1e-3) {
          this.dolly(this._pinchDist / d)
        }
        this._pinchDist = d
        this.update()
        return
      }
      if (!this._drag) {
        return
      }
      const dx = event.clientX - this._drag.x
      const dy = event.clientY - this._drag.y
      this._drag.x = event.clientX
      this._drag.y = event.clientY
      if (this._drag.button === 2 || this._drag.button === 1) {
        this.pan(dx, dy)
      } else {
        this.rotate(dx, dy)
      }
      this.update()
    }
    this._onUp = event => {
      this._pointers.delete(event.pointerId)
      if (this._pointers.size < 2) {
        this._pinchDist = null
      }
      this._drag = null
      if (dom.hasPointerCapture(event.pointerId)) {
        dom.releasePointerCapture(event.pointerId)
      }
    }
    this._onWheel = event => {
      if (!this.enabled || !this.enableZoom) {
        return
      }
      event.preventDefault()
      this.dolly(event.deltaY > 0 ? 1 / 0.95 : 0.95)
      this.update()
    }
    this._onContext = event => event.preventDefault()
    dom.addEventListener('pointerdown', this._onDown)
    dom.addEventListener('pointermove', this._onMove)
    dom.addEventListener('pointerup', this._onUp)
    dom.addEventListener('pointercancel', this._onUp)
    dom.addEventListener('wheel', this._onWheel, { passive: false })
    dom.addEventListener('contextmenu', this._onContext)
  }

  rotate(dx, dy) {
    const height = this.dom.clientHeight || 1
    this._sphericalDelta.theta -= (2 * Math.PI * this.rotateSpeed * dx) / height
    this._sphericalDelta.phi -= (2 * Math.PI * this.rotateSpeed * dy) / height
  }

  pan(dx, dy) {
    const height = this.dom.clientHeight || 1
    const offset = v3sub(this.camera.position, this.target)
    const targetDistance =
      v3length(offset) * Math.tan(this.camera.fov * 0.5 * DEG2RAD)
    const right = v3scale(
      this.camera.right,
      (-2 * dx * targetDistance) / height
    )
    const up = v3scale(this.camera.upVec, (2 * dy * targetDistance) / height)
    this.target = v3add(this.target, v3add(right, up))
  }

  dolly(scale) {
    this._scale *= scale
  }

  // Apply pending input as vector rotations of the camera offset (a trackball),
  // so external moves (resetCamera/fitView) are respected and there is no Euler
  // pole singularity: yaw spins about the world up axis, pitch about the local
  // right axis. The polar clamp only guards the exact pole, where the pitch axis
  // degenerates.
  update() {
    let offset = v3sub(this.camera.position, this.target)
    let radius = v3length(offset) || 1e-6
    offset = rotY(offset, this._sphericalDelta.theta)
    // Local right axis = up x offset (up is world +y).
    const ax = offset[2]
    const az = -offset[0]
    const alen = Math.hypot(ax, az)
    if (alen > 1e-6) {
      offset = rotAxis(
        offset,
        [ax / alen, 0, az / alen],
        this._sphericalDelta.phi
      )
    }
    radius = clamp(radius * this._scale, this.minDistance, this.maxDistance)
    const len = v3length(offset) || 1
    offset = v3scale(offset, radius / len)
    this.camera.position = v3add(this.target, offset)
    this.camera.target = this.target
    this.camera.updateMatrices()
    this._sphericalDelta.theta = 0
    this._sphericalDelta.phi = 0
    this._scale = 1
    this._emitChange()
  }

  dispose() {
    const dom = this.dom
    dom.removeEventListener('pointerdown', this._onDown)
    dom.removeEventListener('pointermove', this._onMove)
    dom.removeEventListener('pointerup', this._onUp)
    dom.removeEventListener('pointercancel', this._onUp)
    dom.removeEventListener('wheel', this._onWheel)
    dom.removeEventListener('contextmenu', this._onContext)
  }
}
