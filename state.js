// Serializable diagram state, shared by undo/redo, autosave and file IO.
import { boxes, links } from './objects'
import { curvature, setCurvature } from './math'
import { clearScene, set, scene, setFog } from './render'
import { updateBox } from './box'
import { updateLink } from './link'
import { surface } from './surface'
import { grid } from './grid'

export const snapshot = () => ({
  version: 1,
  curvature,
  gridVisible: Boolean(grid?.visible),
  surfaceVisible: Boolean(surface?.visible),
  fogEnabled: Boolean(scene?.fog),
  boxes: boxes.map(box => ({
    text: box.text,
    center: [...box.center],
    color: [...box.color],
    fontSize: box.fontSize ?? 256,
    width: box.width,
    height: box.height,
    points: box.points?.map(point => [...point]),
    selected: Boolean(box.selected),
  })),
  links: links.map(link => ({
    boxIndices: link.boxes.map(box => boxes.indexOf(box)),
    color: link.color ?? null,
    selected: Boolean(link.selected),
  })),
})

export const restore = data => {
  if (!data || !Array.isArray(data.boxes) || !Array.isArray(data.links)) {
    throw new Error('Not a Geodetic diagram')
  }

  clearScene()
  setCurvature([-1, 0, 1].includes(data.curvature) ? data.curvature : -1)

  data.boxes.forEach(box => {
    boxes.push({
      text: String(box.text ?? ''),
      center: box.center?.slice(0, 3) ?? [0, 0, 1],
      color: box.color?.slice(0, 3) ?? [0.5, 0.5, 0.5],
      fontSize: Number(box.fontSize) || 256,
      selected: Boolean(box.selected),
    })
  })
  data.links.forEach(link => {
    const pair = (link.boxIndices ?? []).map(index => boxes[index])
    if (pair.length === 2 && pair.every(Boolean)) {
      links.push({
        boxes: pair,
        color: link.color ?? null,
        selected: Boolean(link.selected),
      })
    }
  })

  set()
  boxes.forEach((box, i) => {
    const saved = data.boxes[i]
    if (saved.points?.length === 4) {
      box.points = saved.points.map(point => [...point])
      updateBox(box)
    }
  })
  links.forEach(updateLink)

  grid.visible = Boolean(data.gridVisible)
  surface.visible = Boolean(data.surfaceVisible)
  setFog(Boolean(data.fogEnabled))
}
