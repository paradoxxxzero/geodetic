// Serializable diagram state, shared by undo/redo, autosave and file IO.
import { boxes, links } from './objects'
import { curvature, gridPosition, setCurvature, xy } from './math'
import { clearScene, set, scene, setFog } from './render'
import { updateBox } from './box'
import { boxShape } from './shapes'
import { updateLink } from './link'
import {
  getSurfaceShading,
  getGridEnabled,
  getGridSpacing,
  getGridSpacingAuto,
  setSurfaceShading,
  setGridEnabled,
  setGridSpacing,
} from './surface'
import { getLineWidth, setLineWidth, LINE_WIDTH_DEFAULT } from './lines'

export const snapshot = () => ({
  version: 2,
  curvature,
  gridVisible: getGridEnabled(),
  surfaceVisible: getSurfaceShading(),
  gridSpacing: getGridSpacing(),
  gridSpacingAuto: getGridSpacingAuto(),
  lineWidth: getLineWidth(),
  fogEnabled: Boolean(scene?.fog),
  boxes: boxes.map(box => ({
    text: box.text,
    center: [...box.center],
    color: box.color ? [...box.color] : null,
    textColor: box.textColor ? [...box.textColor] : null,
    fontSize: box.fontSize ?? 256,
    font: box.font,
    shape: box.shape ?? 'box',
    width: box.width,
    height: box.height,
    spin: box.spin ?? 0,
    points: box.points?.map(point => [...point]),
    selected: Boolean(box.selected),
  })),
  links: links.map(link => ({
    boxIndices: link.boxes.map(box => boxes.indexOf(box)),
    color: link.color ?? null,
    head: link.head ?? 'none',
    tail: link.tail ?? 'none',
    label: link.label ?? '',
    selected: Boolean(link.selected),
  })),
})

// A saved point is usable only when all three coordinates are finite; older
// or hand-edited files can carry NaN/null from a bad curvature conversion.
export const finitePoint = point =>
  Array.isArray(point) &&
  point.length >= 3 &&
  point.slice(0, 3).every(value => Number.isFinite(value))

export const restore = data => {
  if (!data || !Array.isArray(data.boxes) || !Array.isArray(data.links)) {
    throw new Error('Not a Geodetic diagram')
  }

  clearScene()
  setCurvature(Number.isFinite(data.curvature) ? data.curvature : -1)
  // Before set(): the ribbons built there read the width on creation.
  setLineWidth(
    Number.isFinite(data.lineWidth) ? data.lineWidth : LINE_WIDTH_DEFAULT
  )

  data.boxes.forEach((box, i) => {
    boxes.push({
      text: String(box.text ?? ''),
      // A box without a usable centre lands on the centred grid (the same
      // fallback the DOT parser uses) rather than the origin, where the force
      // layout's tangents vanish and a coordinate-less diagram could not
      // spread out.
      center: finitePoint(box.center)
        ? box.center.slice(0, 3)
        : xy(gridPosition(i, data.boxes.length)),
      color: box.color?.slice(0, 3) ?? null,
      textColor: box.textColor?.slice(0, 3) ?? null,
      fontSize: Number(box.fontSize) || 256,
      // Older saves predate the font field; createBox() falls back to the
      // default when it is missing.
      font: box.font,
      shape: boxShape(box.shape),
      // Older saves predate the spin field; createBox() defaults a missing
      // angle to 0.
      spin: Number(box.spin) || 0,
      selected: Boolean(box.selected),
    })
  })
  data.links.forEach(link => {
    const pair = (link.boxIndices ?? []).map(index => boxes[index])
    if (pair.length === 2 && pair.every(Boolean)) {
      links.push({
        boxes: pair,
        color: link.color ?? null,
        // head/tail are the arrowhead styles; older saves carry a single
        // `directed` flag that createLink maps onto the two ends.
        head: link.head,
        tail: link.tail,
        directed: Boolean(link.directed),
        label: String(link.label ?? ''),
        selected: Boolean(link.selected),
      })
    }
  })

  set()
  boxes.forEach((box, i) => {
    const saved = data.boxes[i]
    // Only reuse saved corners when they are finite and match the shape's
    // outline length; otherwise keep the points createBox() just derived from
    // the (sanitized) center.
    if (
      saved.points?.length === box.points?.length &&
      saved.points.every(finitePoint)
    ) {
      box.points = saved.points.map(point => point.slice(0, 3))
      updateBox(box)
    }
  })
  links.forEach(updateLink)

  setGridEnabled(Boolean(data.gridVisible))
  setSurfaceShading(Boolean(data.surfaceVisible))
  // Older saves predate gridSpacingAuto; treat a missing flag as "follow the
  // curvature" so they pick up the adaptive default instead of a stale value.
  setGridSpacing(
    Number.isFinite(data.gridSpacing) ? data.gridSpacing : 1,
    data.gridSpacingAuto ?? true
  )
  // v1 saves recorded fogEnabled: false under the old no-fog default; that
  // flag is an artifact, not a choice, so the current default (on) applies.
  // v2+ saves carry the user's actual toggle state.
  setFog((data.version ?? 1) >= 2 ? Boolean(data.fogEnabled) : true)
  // The whole diagram was replaced (undo/redo, file load, DOT apply): let the
  // UI reset controls that track it, like the global scale slider.
  window.dispatchEvent(new Event('geodetic:diagram-replaced'))
}
