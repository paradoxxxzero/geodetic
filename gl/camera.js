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
  qMul,
  qAxisAngle,
  qRotate,
  qNormalize,
  m4lookAt,
  m4perspective,
  m4multiply,
  m4invert,
  m4column,
  project,
} from './math'

const DEG2RAD = Math.PI / 180
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

// Rest pose of the camera rig in world axes: the offset from target, the up
// vector and the right vector (up x offset, the pitch axis). The trackball
// quaternion maps these to the current orientation, so both drag axes stay
// perpendicular to the view direction at every orientation.
const REST_OFFSET = [0, 0, -1]
const REST_UP = [0, 1, 0]
const REST_RIGHT = [-1, 0, 0]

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
    this.target = v3(0, 0, 0)
    this.rotateSpeed = 1
    // Trackball orientation: a unit quaternion mapping the rest pose (REST_*)
    // onto world axes. Drag deltas compose as world-axis rotations of it, so
    // there is no theta/phi parameterisation and no pole singularity (gimbal
    // lock): yaw and pitch stay well defined even looking straight down.
    this._orientation = [0, 0, 0, 1]
    this._sphericalDelta = { theta: 0, phi: 0 }
    this._scale = 1
    this._changeListeners = []
    // This is a pure camera controller: the gesture manager owns every pointer
    // and wheel event and calls rotate/pan/dolly/update, so no DOM listeners
    // live here any more.
  }

  addEventListener(type, listener) {
    if (type === 'change') {
      this._changeListeners.push(listener)
    }
  }

  _emitChange() {
    this._changeListeners.forEach(listener => listener())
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

  // Drop the accumulated orientation. External repositioning of the rig
  // (resetCamera) sets position/target directly; the next update() then
  // rebuilds position and up from the rest pose instead of fighting it.
  resetOrientation() {
    this._orientation = [0, 0, 0, 1]
    this._sphericalDelta.theta = 0
    this._sphericalDelta.phi = 0
  }

  // Apply pending input as world-axis rotations of the orientation quaternion
  // (a trackball): yaw about the camera up, pitch about its right. Both axes
  // are rotations of the rest pose, hence perpendicular to the view direction
  // at every orientation, so neither drag degenerates near the poles.
  update() {
    let q = this._orientation
    const up = qRotate(q, REST_UP)
    const right = qRotate(q, REST_RIGHT)
    if (this._sphericalDelta.theta) {
      q = qMul(qAxisAngle(up, this._sphericalDelta.theta), q)
    }
    if (this._sphericalDelta.phi) {
      q = qMul(qAxisAngle(right, this._sphericalDelta.phi), q)
    }
    this._orientation = qNormalize(q)
    const radius = clamp(
      (v3length(v3sub(this.camera.position, this.target)) || 1e-6) *
        this._scale,
      this.minDistance,
      this.maxDistance
    )
    this.camera.position = v3add(
      this.target,
      v3scale(qRotate(this._orientation, REST_OFFSET), radius)
    )
    this.camera.up = qRotate(this._orientation, REST_UP)
    this.camera.target = this.target
    this.camera.updateMatrices()
    this._sphericalDelta.theta = 0
    this._sphericalDelta.phi = 0
    this._scale = 1
    this._emitChange()
  }

  // No DOM listeners to detach any more (the gesture manager owns input);
  // this only drops the change subscribers.
  dispose() {
    this._changeListeners.length = 0
  }
}
