// Thin wrapper over a compiled WebGL2 program: caches uniform locations and
// offers typed setters so the draw code stays terse.

export class Program {
  constructor(gl, vsSource, fsSource) {
    this.gl = gl
    const vs = compile(gl, gl.VERTEX_SHADER, vsSource)
    const fs = compile(gl, gl.FRAGMENT_SHADER, fsSource)
    const program = gl.createProgram()
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    // Fixed attribute slots so meshes do not need to query locations: 0 is the
    // position, 1 the UV (present only on the textured program).
    gl.bindAttribLocation(program, 0, 'aPosition')
    gl.bindAttribLocation(program, 1, 'aUV')
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program))
    }
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    this.program = program
    this.uniforms = new Map()
  }

  location(name) {
    if (!this.uniforms.has(name)) {
      this.uniforms.set(name, this.gl.getUniformLocation(this.program, name))
    }
    return this.uniforms.get(name)
  }

  use() {
    this.gl.useProgram(this.program)
    return this
  }

  setMat4(name, value) {
    this.gl.uniformMatrix4fv(this.location(name), false, value)
  }
  setVec2(name, x, y) {
    this.gl.uniform2f(this.location(name), x, y)
  }
  setVec3(name, x, y, z) {
    this.gl.uniform3f(this.location(name), x, y, z)
  }
  setVec4(name, x, y, z, w) {
    this.gl.uniform4f(this.location(name), x, y, z, w)
  }
  setFloat(name, value) {
    this.gl.uniform1f(this.location(name), value)
  }
  setInt(name, value) {
    this.gl.uniform1i(this.location(name), value)
  }
  // Bind a texture to unit 0 and point the sampler uniform at it.
  setTexture(name, texture) {
    this.gl.activeTexture(this.gl.TEXTURE0)
    this.gl.bindTexture(this.gl.TEXTURE_2D, texture)
    this.gl.uniform1i(this.location(name), 0)
  }

  dispose() {
    this.gl.deleteProgram(this.program)
  }
}

const compile = (gl, type, source) => {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader))
  }
  return shader
}
