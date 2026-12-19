// GPU-side geometry: a canvas texture and a mesh (VAO + position/UV/index
// buffers). Meshes keep their buffers alive and rewrite positions in place on
// each render (the diagram is re-embedded on curvature steps without
// reallocating), mirroring the old BufferAttribute + needsUpdate flow.

export class Texture {
  constructor(gl, canvas, anisotropy = 1) {
    this.gl = gl
    this.texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    // Canvas rows run top-down; flip so UV (0,0) is the image bottom-left,
    // matching the UV layout the shapes were authored against.
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      gl.LINEAR_MIPMAP_LINEAR
    )
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    if (anisotropy > 1) {
      const ext = gl.getExtension('EXT_texture_filter_anisotropic')
      if (ext) {
        gl.texParameterf(
          gl.TEXTURE_2D,
          ext.TEXTURE_MAX_ANISOTROPY_EXT,
          Math.min(anisotropy, ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)
        )
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, null)
  }

  dispose() {
    this.gl.deleteTexture(this.texture)
  }
}

export class Mesh {
  constructor(gl, { positions, uvs = null, index = null, dynamic = true }) {
    this.gl = gl
    this.visible = true
    this.renderOrder = 0
    this.count = index ? index.length : positions.length / 3
    this.indexed = Boolean(index)
    this.hasUV = Boolean(uvs)
    // CPU-side copies kept for raycasting and in-place updates; setPositions()
    // writes into the same array the renderer uploads, so picking always sees
    // current geometry.
    this.positionArray = positions
    this.uvArray = uvs
    this.indexArray = index
    // Assigned by the consumer after construction (see lines.js materials).
    this.material = null

    this.vao = gl.createVertexArray()
    gl.bindVertexArray(this.vao)

    this.positionBuffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      positions,
      dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW
    )
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)

    if (uvs) {
      this.uvBuffer = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuffer)
      gl.bufferData(
        gl.ARRAY_BUFFER,
        uvs,
        dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW
      )
      gl.enableVertexAttribArray(1)
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0)
    }

    if (index) {
      this.indexBuffer = gl.createBuffer()
      const data =
        positions.length > 65535
          ? new Uint32Array(index)
          : new Uint16Array(index)
      this.indexType =
        data.BYTES_PER_ELEMENT === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data, gl.STATIC_DRAW)
    }
    gl.bindVertexArray(null)
  }

  setPositions(array) {
    const gl = this.gl
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, array)
  }

  setUVs(array) {
    const gl = this.gl
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, array)
  }

  draw(gl) {
    gl.bindVertexArray(this.vao)
    if (this.indexed) {
      gl.drawElements(gl.TRIANGLES, this.count, this.indexType, 0)
    } else {
      gl.drawArrays(gl.TRIANGLES, 0, this.count)
    }
    gl.bindVertexArray(null)
  }

  dispose() {
    const gl = this.gl
    gl.deleteVertexArray(this.vao)
    gl.deleteBuffer(this.positionBuffer)
    if (this.uvBuffer) gl.deleteBuffer(this.uvBuffer)
    if (this.indexBuffer) gl.deleteBuffer(this.indexBuffer)
  }
}
