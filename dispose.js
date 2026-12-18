// Three.js does not release GPU resources when an object is removed from the
// scene. Call this before dropping any mesh, line or texture we created.
export const disposeObject = object => {
  object.traverse(child => {
    child.geometry?.dispose()

    const materials = Array.isArray(child.material)
      ? child.material
      : child.material
        ? [child.material]
        : []
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value?.isTexture) {
          value.dispose()
        }
      }
      material.dispose()
    }
  })
}
