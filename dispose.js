// WebGL does not release GPU resources when an object is removed from the
// scene. Call this before dropping any mesh we created: it frees the mesh's
// vertex/index buffers and any canvas texture its material holds.
export const disposeObject = object => {
  if (!object) {
    return
  }
  object.dispose?.()
  const material = object.material
  if (material?.texture) {
    material.texture.dispose()
  }
}
