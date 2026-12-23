// Post-process effects, applied after the scene is rendered to an offscreen
// buffer. Each canvas style can ask for a signature treatment here:
//   bloom     — Synthwave: blur the scene and add it back for a neon glow.
//   scanline  — Futuristic: a faint horizontal holo sheen.
//   vignette  — Blueprint: a soft darkening at the edges, like a framed sheet.
//
// The scene is drawn into a multisampled buffer, resolved into `sceneTex`, then
// a composite pass mixes everything back to the default framebuffer. With no
// effect active the composite is a plain 1:1 copy; the offscreen path runs
// regardless so the multisample count stays under our control — the default
// framebuffer's is browser-picked and thin strokes alias at that.
import { Program } from './program'

const QUAD_VS = /* glsl */ `#version 300 es
  in vec2 aPosition;
  out vec2 vUV;
  void main() {
    vUV = aPosition * 0.5 + 0.5;
    gl_Position = vec4(aPosition, 0.0, 1.0);
  }
`

// Separable 9-tap Gaussian; `uDirection` is the texel step (1/w or 1/h).
const BLUR_FS = /* glsl */ `#version 300 es
  precision highp float;
  uniform sampler2D uMap;
  uniform vec2 uDirection;
  in vec2 vUV;
  out vec4 fragColor;
  void main() {
    float w[5];
    w[0] = 0.227027; w[1] = 0.1945946; w[2] = 0.1216216; w[3] = 0.054054; w[4] = 0.016216;
    vec3 c = texture(uMap, vUV).rgb * w[0];
    for (int i = 1; i < 5; i++) {
      vec2 o = uDirection * float(i);
      c += texture(uMap, vUV + o).rgb * w[i];
      c += texture(uMap, vUV - o).rgb * w[i];
    }
    fragColor = vec4(c, 1.0);
  }
`

const COMPOSITE_FS = /* glsl */ `#version 300 es
  precision highp float;
  uniform sampler2D uScene;
  uniform sampler2D uBlur;
  uniform float uBloom;
  uniform float uScanline;
  uniform float uVignette;
  in vec2 vUV;
  out vec4 fragColor;
  void main() {
    vec3 c = texture(uScene, vUV).rgb;
    if (uBloom > 0.0) {
      c += texture(uBlur, vUV).rgb * uBloom;
    }
    if (uScanline > 0.0) {
      // One darkened row every few pixels: a faint holographic sheen, not a CRT.
      float row = 0.5 + 0.5 * sin(gl_FragCoord.y * 1.8);
      c *= 1.0 - uScanline * row;
    }
    if (uVignette > 0.0) {
      vec2 d = vUV - 0.5;
      c *= 1.0 - uVignette * dot(d, d) * 1.6;
    }
    fragColor = vec4(c, 1.0);
  }
`

const createTarget = (gl, width, height) => {
  const texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA8,
    width,
    height,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    null
  )
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  const framebuffer = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    texture,
    0
  )
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  return { texture, framebuffer, width, height }
}

const disposeTarget = (gl, target) => {
  if (!target) {
    return
  }
  gl.deleteTexture(target.texture)
  gl.deleteFramebuffer(target.framebuffer)
}

// A multisampled colour renderbuffer. The default framebuffer's antialias flag
// does not apply to offscreen textures, so the scene is rendered here and
// resolved (blitted) into a plain texture afterwards to keep edges smooth.
// Returns null when multisampling is unavailable or the driver rejects the
// storage: mobile GPUs vary widely here, and drawing into an incomplete
// framebuffer would blank the post-processed view, so the caller falls back
// to rendering the scene straight into the plain target (see bindScene).
const createMsaa = (gl, width, height, samples) => {
  if (samples < 2) {
    return null
  }
  const renderbuffer = gl.createRenderbuffer()
  gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer)
  gl.renderbufferStorageMultisample(
    gl.RENDERBUFFER,
    samples,
    gl.RGBA8,
    width,
    height
  )
  const framebuffer = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  gl.framebufferRenderbuffer(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.RENDERBUFFER,
    renderbuffer
  )
  const complete =
    gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  if (!complete) {
    gl.deleteRenderbuffer(renderbuffer)
    gl.deleteFramebuffer(framebuffer)
    return null
  }
  return { renderbuffer, framebuffer, width, height }
}

const disposeMsaa = (gl, msaa) => {
  if (!msaa) {
    return
  }
  gl.deleteRenderbuffer(msaa.renderbuffer)
  gl.deleteFramebuffer(msaa.framebuffer)
}

export const createPostFX = gl => {
  const programs = {
    blur: new Program(gl, QUAD_VS, BLUR_FS),
    composite: new Program(gl, QUAD_VS, COMPOSITE_FS),
  }
  // Oversized triangle covering the screen; uv is derived from the position.
  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]),
    gl.STATIC_DRAW
  )
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.bindVertexArray(null)

  // MAX_SAMPLES can be 0 (no multisample support at all); never force a
  // sample count the device did not report. 8 is the ceiling: past it the
  // bandwidth cost outweighs the smoothing on thin strokes.
  const samples = Math.min(8, gl.getParameter(gl.MAX_SAMPLES) || 0)
  let scene = null
  let msaa = null
  let blurA = null
  let blurB = null

  const resize = (width, height) => {
    ;[scene, blurA, blurB].forEach(t => disposeTarget(gl, t))
    disposeMsaa(gl, msaa)
    const halfW = Math.max(1, Math.floor(width / 2))
    const halfH = Math.max(1, Math.floor(height / 2))
    scene = createTarget(gl, width, height)
    msaa = createMsaa(gl, width, height, samples)
    blurA = createTarget(gl, halfW, halfH)
    blurB = createTarget(gl, halfW, halfH)
  }

  const drawQuad = () => {
    gl.bindVertexArray(vao)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindVertexArray(null)
  }

  const bind = target => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null)
    gl.viewport(
      0,
      0,
      target ? target.width : gl.drawingBufferWidth,
      target ? target.height : gl.drawingBufferHeight
    )
  }

  // Render the finished scene (already in `scene`) to the screen, applying the
  // requested effects. `effect` = { bloom, scanline, vignette } amounts.
  const present = effect => {
    gl.disable(gl.BLEND)
    bind(null)
    programs.composite.use()
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, scene.texture)
    gl.uniform1i(programs.composite.location('uScene'), 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, blurB.texture)
    gl.uniform1i(programs.composite.location('uBlur'), 1)
    programs.composite.setFloat('uBloom', effect.bloom || 0)
    programs.composite.setFloat('uScanline', effect.scanline || 0)
    programs.composite.setFloat('uVignette', effect.vignette || 0)
    drawQuad()

    gl.enable(gl.BLEND)
  }

  // Separable blur of the scene into `blurB` (half res): horizontal into
  // blurA, then vertical into blurB. Threshold-free — the blur naturally
  // concentrates around the brightest elements, which is the neon glow.
  const bloom = () => {
    programs.blur.use()
    gl.uniform1i(programs.blur.location('uMap'), 0)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, scene.texture)
    bind(blurA)
    programs.blur.setVec2('uDirection', 1 / scene.width, 0)
    drawQuad()
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, blurA.texture)
    bind(blurB)
    programs.blur.setVec2('uDirection', 0, 1 / blurA.height)
    drawQuad()
  }

  // Resolve the multisampled scene buffer into the plain `scene` texture so the
  // bloom/composite passes sample a resolved image. Must run after the scene is
  // drawn and before bloom/present. Without MSAA the scene was drawn straight
  // into the plain target, so there is nothing to resolve.
  const resolve = () => {
    if (!msaa) {
      return
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, msaa.framebuffer)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, scene.framebuffer)
    gl.blitFramebuffer(
      0,
      0,
      msaa.width,
      msaa.height,
      0,
      0,
      scene.width,
      scene.height,
      gl.COLOR_BUFFER_BIT,
      gl.NEAREST
    )
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
  }

  return {
    resize,
    // The caller binds this (the multisampled buffer, or the plain scene
    // target when MSAA is unavailable) before rendering the scene, then calls
    // resolve(), bloom() and present() in order.
    bindScene: () => {
      const target = msaa || scene
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
      gl.viewport(0, 0, target.width, target.height)
    },
    resolve,
    bloom,
    present,
    dispose: () => {
      ;[scene, blurA, blurB].forEach(t => disposeTarget(gl, t))
      disposeMsaa(gl, msaa)
      Object.values(programs).forEach(p => p.dispose())
      gl.deleteVertexArray(vao)
      gl.deleteBuffer(buffer)
    },
  }
}
