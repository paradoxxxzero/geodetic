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
    this._onDown = event => {
      if (!this.enabled) {
        return
      }
      dom.setPointerCapture(event.pointerId)
      this._drag = { x: event.clientX, y: event.clientY, button: event.button }
    }
    this._onMove = event => {
      if (!this.enabled || !this._drag) {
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

  // Re-derive the spherical offset from the current camera position so external
  // moves (resetCamera/fitView) are respected, then apply pending input.
  update() {
    const offset = v3sub(this.camera.position, this.target)
    let radius = v3length(offset) || 1e-6
    let theta = Math.atan2(offset[0], offset[2])
    let phi = Math.acos(clamp(offset[1] / radius, -1, 1))
    theta += this._sphericalDelta.theta
    phi += this._sphericalDelta.phi
    phi = clamp(phi, this.minPolarAngle, this.maxPolarAngle)
    radius = clamp(radius * this._scale, this.minDistance, this.maxDistance)
    const sinPhi = Math.sin(phi)
    this.camera.position = v3add(this.target, [
      radius * sinPhi * Math.sin(theta),
      radius * Math.cos(phi),
      radius * sinPhi * Math.cos(theta),
    ])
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
