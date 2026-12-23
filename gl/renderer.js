// The WebGL2 renderer: owns the context, the three programs, the scene
// collection and the on-demand draw. Everything is drawn with depth testing off
// and alpha blending on, painted in renderOrder order (the diagram is a
// painter's algorithm on the curved surface, exactly as the Three.js version
// behaved with depthTest:false materials).
//
// `gl`, `canvas` and `anisotropy` are live module bindings: initGL() assigns
// them once and every importer sees the current value.

import { Program } from './program'
import { createPostFX } from './post'
import {
  SOLID_VS,
  SOLID_FS,
  TEXTURED_VS,
  TEXTURED_FS,
  SURFACE_VS,
  SURFACE_FS,
} from './shaders'

export let gl = null
export let canvas = null
let programs = null
export let anisotropy = 1

// Post-process state. `postEffect` is null for a plain draw, or an object with
// bloom/scanline/vignette amounts set by the active canvas style (see render.js).
let postFX = null
let postEffect = null

export const setPostEffect = effect => {
  postEffect = effect
}

// Flat scene: children are Mesh objects carrying their own material,
// renderOrder and visible flag. add()/remove() keep the list in insertion order;
// the draw sorts by renderOrder each frame.
export const scene = {
  children: [],
  add(child) {
    if (!this.children.includes(child)) {
      this.children.push(child)
    }
  },
  remove(child) {
    const index = this.children.indexOf(child)
    if (index >= 0) {
      this.children.splice(index, 1)
    }
  },
}

const clearColor = [1, 1, 1]
export const fog = { enabled: true, color: [1, 1, 1], near: 0.1, far: 40 }
// Fog starts enabled; scene.fog doubles as the enabled marker render.js reads
// (setFog/toggleFog/snapshot all key off it).
scene.fog = fog

export const initGL = canvasElement => {
  // Opaque canvas: the backdrop is translucent (0.45) and blends over the clear
  // colour inside the canvas. With a transparent canvas the page background
  // would bleed through the translucent sheet and wash it out, so keep alpha 1.
  const context = canvasElement.getContext('webgl2', {
    antialias: true,
    alpha: false,
  })
  if (!context) {
    throw new Error('WebGL2 is not available')
  }
  gl = context
  canvas = canvasElement
  programs = {
    solid: new Program(gl, SOLID_VS, SOLID_FS),
    textured: new Program(gl, TEXTURED_VS, TEXTURED_FS),
    surface: new Program(gl, SURFACE_VS, SURFACE_FS),
  }
  const ext = gl.getExtension('EXT_texture_filter_anisotropic')
  anisotropy = ext ? Math.min(16, ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
  gl.disable(gl.DEPTH_TEST)
  gl.disable(gl.CULL_FACE)
  gl.clearColor(...clearColor, 1)
  postFX = createPostFX(gl)
  postFX.resize(canvas.width, canvas.height)
  return gl
}

export const resize = (width, height, pixelRatio) => {
  canvas.width = Math.round(width * pixelRatio)
  canvas.height = Math.round(height * pixelRatio)
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  gl.viewport(0, 0, canvas.width, canvas.height)
  postFX?.resize(canvas.width, canvas.height)
}

export const setClearColor = color => {
  clearColor[0] = color[0]
  clearColor[1] = color[1]
  clearColor[2] = color[2]
  gl.clearColor(color[0], color[1], color[2], 1)
}

export const setFog = (enabled, color, near, far) => {
  fog.enabled = enabled
  if (color) {
    fog.color[0] = color[0]
    fog.color[1] = color[1]
    fog.color[2] = color[2]
  }
  if (near !== undefined) fog.near = near
  if (far !== undefined) fog.far = far
}

const setShared = (program, camera) => {
  program.setMat4('uView', camera.view)
  program.setMat4('uViewProj', camera.viewProj)
  program.setFloat('uFogEnabled', fog.enabled ? 1 : 0)
  program.setVec3('uFogColor', fog.color[0], fog.color[1], fog.color[2])
  program.setVec2('uFogRange', fog.near, fog.far)
}

const drawChildren = camera => {
  const drawables = scene.children
    .filter(child => child.visible && child.material)
    .sort((a, b) => a.renderOrder - b.renderOrder)
  let current = null
  drawables.forEach(child => {
    const material = child.material
    const program = programs[material.type]
    if (program !== current) {
      program.use()
      setShared(program, camera)
      current = program
    }
    if (material.type === 'solid') {
      // Colours are usually [r, g, b]; alpha defaults to opaque so a plain
      // rgb triple never blends away to NaN.
      const [r, g, b, a = 1] = material.color
      program.setVec4('uColor', r, g, b, a)
    } else if (material.type === 'textured') {
      const tint = material.tint || [1, 1, 1, 1]
      program.setVec4('uTint', tint[0], tint[1], tint[2], tint[3])
      if (material.texture) {
        program.setTexture('uMap', material.texture.texture)
      }
    } else if (material.type === 'surface') {
      program.setVec3(
        'uCameraPos',
        camera.position[0],
        camera.position[1],
        camera.position[2]
      )
      // The fullscreen backdrop reconstructs its view ray per pixel from the
      // inverse view-projection.
      program.setMat4('uInvViewProj', camera.invViewProj)
      material.applyUniforms?.(program)
    }
    child.draw(gl)
  })
}

// Effect amounts for the plain (no-style) draw: the present pass is then a
// 1:1 copy of the resolved scene, with no bloom/scanline/vignette.
const PLAIN_EFFECT = { bloom: 0, scanline: 0, vignette: 0 }

export const drawScene = camera => {
  if (!gl || !camera) {
    return
  }
  // The scene always goes through the multisampled offscreen buffer, even with
  // no effect active: the default framebuffer's sample count is browser-picked
  // (commonly 4x) and thin strokes alias at that, while the offscreen buffer's
  // is ours to raise (see post.js). The scene pass keeps blending on (the
  // backdrop blends over the clear colour); the post passes disable it
  // themselves.
  postFX.bindScene()
  gl.clear(gl.COLOR_BUFFER_BIT)
  drawChildren(camera)
  // Resolve the multisampled buffer into the plain texture the passes read.
  postFX.resolve()
  if (postEffect) {
    if (postEffect.bloom) {
      postFX.bloom()
    }
    postFX.present(postEffect)
  } else {
    postFX.present(PLAIN_EFFECT)
  }
}
