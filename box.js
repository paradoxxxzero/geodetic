import { Mesh, Texture } from './gl/mesh'
import { gl, anisotropy, scene } from './gl/renderer'
import { linearToSrgb, hexToRgb, rgbToHex, hexCss } from './gl/color'
import { createRibbon, fillRibbon } from './ribbon'
import { createStrokeMaterial, getLineWidth } from './lines'
import {
  curvature,
  curve,
  curveCount,
  surfacePoint,
  curvatureSizeScale,
  curvatureSpin,
} from './math'
import {
  boxShape,
  shapeTessellation,
  circleFaceUVs,
  outlinePoints,
  shapeUVs,
  polarTessellation,
  subdivideOutline,
} from './shapes'
import { makeTextTexture, camera, getPostStrength } from './render'
import { boxes } from './objects'
import { disposeObject } from './dispose'
import {
  canvasColors,
  canvasTheme,
  canvasStyle,
  canvasFont,
  selectionColor,
} from './theme'
import { wobbleOffsets, seedOf } from './sketch'

const BOX_PRECISION = 1 / 25
const EDGE = curveCount(BOX_PRECISION)
const FIRST_LAYER = 10
// Corner indices in the deduped border loop: p1, p2, p3, p4.
const BOX_CORNERS = [0, EDGE - 1, 2 * (EDGE - 1), 3 * (EDGE - 1)]
// The point shape is a dot, not a label: a fixed small size, no text texture.
const POINT_SIZE = 0.06
// Conforming tessellation for non-rectangular shapes (see createBox/updateBox):
// the face is a polar grid over the subdivided outline (local edges stay around
// FACE_TARGET / half-extent, so world edges stay around FACE_TARGET) before
// being mapped onto the quadric, and the border ribbon is built over the face's
// boundary loop so stroke and face share the exact same silhouette.
const FACE_TARGET = 0.06

// Rectangular faces keep the geodesic EDGE x EDGE grid, so the triangle
// topology is the same for every box; build it once and share it.
const buildRectangularIndex = () => {
  const index = []
  for (let i = 1; i < EDGE; i++) {
    for (let j = 1; j < EDGE; j++) {
      const a = (i - 1) * EDGE + j - 1
      const b = i * EDGE + j - 1
      const c = (i - 1) * EDGE + j
      const d = i * EDGE + j
      index.push(a, b, c, c, b, d)
    }
  }
  return index
}
const RECTANGULAR_INDEX = buildRectangularIndex()

// Paint order: unselected boxes are painted far-to-near (depth testing is off,
// so the painter's algorithm must order them by distance or nodes on the far
// side of a spherical sheet would paint over the near side), then every
// selected face rises above all unselected boxes, and selected borders on top.
export const updateLayers = () => {
  const unselected = boxes.filter(box => !box.selected)
  const selected = boxes.filter(box => box.selected)
  let order = FIRST_LAYER

  const dist = box =>
    camera
      ? Math.hypot(
          box.center[0] - camera.position[0],
          box.center[1] - camera.position[1],
          box.center[2] - camera.position[2]
        )
      : 0
  ;[...unselected]
    .sort((a, b) => dist(b) - dist(a))
    .forEach(box => {
      box.mesh.renderOrder = order++
      box.line.renderOrder = order++
    })
  selected.forEach(box => {
    box.mesh.renderOrder = order++
  })
  selected.forEach(box => {
    box.line.renderOrder = order++
  })
}

// The label colour is baked into the face texture, so the face colour has to be
// baked too (the material tint then goes white). box.color has always been fed
// to the renderer as a linear value that gets encoded on output, which reads
// brighter than the sRGB value itself; baking the face through the same sRGB
// encode reproduces that look exactly, so only the label changes.
//
// Nodes carry no colour of their own by default: the face takes the theme's
// background and the label the theme's foreground, so a palette change
// re-skins the diagram (rebuildThemedBoxes). An explicit colour — the
// inspector, a DOT file, a save — wins over the theme.

// Border colour follows selection / hover / theme.
const borderColors = box =>
  hexToRgb(
    box.selected
      ? selectionColor
      : box.hovered
        ? canvasColors[canvasTheme].hover
        : canvasColors[canvasTheme].line
  )

// The Grid paper style draws with a thicker, marker-like stroke so the
// hand-sketched wobble reads clearly. The face boundary moves with the border
// (same offsets), so the amplitude is no longer capped by the half-width the
// way a stroke-only wobble had to be; the seed is derived from the label so
// the pattern is stable per box. The FX slider scales the amplitude: 0 gives
// clean plotted lines, 1 the default hand-drawn look.
const SKETCH_SCALE = 1.7
const strokeHalf = () =>
  (canvasStyle === 'paper' ? getLineWidth() * SKETCH_SCALE : getLineWidth()) / 2
const sketchOffsets = (loop, box) =>
  canvasStyle === 'paper'
    ? wobbleOffsets(
        loop,
        seedOf(box.text),
        strokeHalf() * 3 * getPostStrength(),
        true
      )
    : null
const applyOffsets = (points, offsets) =>
  offsets
    ? points.map((p, i) => [
        p[0] + offsets[i][0],
        p[1] + offsets[i][1],
        p[2] + offsets[i][2],
      ])
    : points

// Shrink a box's outline radially about its centre for positively curved
// surfaces (see curvatureSizeScale). The corners are projected back onto the
// quadric so the box stays on the surface.
export const applyCurvatureScale = box => {
  const s = curvatureSizeScale(curvature)
  if (s === 1) {
    return
  }
  const [cx, cy, cz] = box.center
  box.points = box.points.map(([x, y, z]) =>
    surfacePoint({
      x: cx + s * (x - cx),
      y: cy + s * (y - cy),
      z: cz + s * (z - cz),
    })
  )
}

export const createBox = box => {
  box.shape = boxShape(box.shape)
  // The shape the geometry was actually built with; rebuildBox() compares
  // against it to decide whether the old outline may be rescaled.
  box.shapeBuilt = box.shape
  // Rotation about the surface normal at the centre, in radians. Rectangular
  // boxes carry it in their (spun) corner points; every other shape rebuilds
  // from the local tessellation and reads this angle in updateBox(). ??= keeps
  // a rebuilt box's rotation; a shape change resets it (see rebuildBox).
  box.spin ??= 0
  // Boxes carry no font of their own by default: the label falls back to the
  // selected style's font (canvasFont), so a palette change re-skins the
  // typography along with the colours. An explicit font — the inspector, a DOT
  // file, a save — wins over the theme.
  const rectangular = box.shape === 'box'
  const isPoint = box.shape === 'point'
  let canvas = null
  let textureAspect = 1
  if (isPoint) {
    box.width = POINT_SIZE
    box.height = POINT_SIZE
  } else {
    // Both colours are baked into the texture: the face (through the sRGB
    // encode, to keep the legacy look) and the label (fontcolor, accurate).
    const faceHex = box.color
      ? rgbToHex(box.color.map(linearToSrgb))
      : hexCss(canvasColors[canvasTheme].background)
    const textHex = box.textColor
      ? rgbToHex(box.textColor.map(linearToSrgb))
      : hexCss(canvasColors[canvasTheme].line)
    const texture = makeTextTexture(
      box.text,
      box.fontSize,
      faceHex,
      textHex,
      box.font || canvasFont()
    )
    canvas = texture.canvas
    textureAspect = texture.width / texture.height
    // The texture is supersampled; divide the pixel size back down so the box
    // keeps its world dimensions.
    const boxRatio = 0.001 / texture.scale
    box.width = texture.width * boxRatio
    box.height = texture.height * boxRatio
  }
  // The local tessellation (outline, fans, triangles, UVs) is shared per shape;
  // only the surface positions below are per-box. A circle is drawn with a
  // uniform radius, so its label needs an aspect-correct rectangle instead of
  // the shared square (see circleFaceUVs).
  const tess = shapeTessellation(box.shape)
  const { outline, fans } = tess
  // Conforming tessellation for non-rectangular shapes: the face is a polar
  // grid over the subdivided outline and the border ribbon runs over the same
  // loop, so every vertex can be mapped onto the quadric and the face + border
  // hug the surface instead of cutting across it. The target is in local units;
  // dividing by the world half-extent keeps world edges around FACE_TARGET at
  // any box size.
  const half =
    (box.shape === 'circle' ? Math.max(box.width, box.height) : box.width) / 2
  const target = FACE_TARGET / Math.max(half, 1e-6)
  const border = rectangular ? null : subdivideOutline(outline, target)
  const faceTess = rectangular
    ? null
    : polarTessellation(outline, border, target)
  box.faceMesh = faceTess
  box.borderMesh = border
  box.borderPoints = null
  const faceVerts = faceTess ? faceTess.verts : outline
  const faceUVs =
    box.shape === 'circle' && canvas
      ? circleFaceUVs(faceVerts, textureAspect)
      : shapeUVs(faceVerts, tess.square)
  box.points = outlinePoints(
    box.shape,
    box.center,
    box.width,
    box.height,
    outline
  )
  applyCurvatureScale(box)
  // Border fans round the sharp corners; each outline corner lands at its index
  // in the subdivided border loop.
  box.fans = rectangular ? BOX_CORNERS : fans.map(i => border.cornerAt[i])

  // Rectangular boxes keep the geodesic EDGE x EDGE grid (each edge and each
  // cross-section sampled, so the face follows the quadric); every other shape
  // is a polar grid over its outline, whose vertices sit on the surface.
  // Buffers and topology are allocated once; only positions change when the
  // diagram is transformed.
  const vertexCount = rectangular ? EDGE * EDGE : faceVerts.length
  const positions = new Float32Array(3 * vertexCount)
  const uvs = new Float32Array(2 * vertexCount)
  const index = rectangular ? RECTANGULAR_INDEX : faceTess.tris
  if (!rectangular) {
    uvs.set(faceUVs)
  }

  // The border is a closed ribbon over the subdivided outline (the same loop the
  // face boundary uses); fans at the sharp corners keep the joins round.
  const lineMesh = new Mesh(
    gl,
    createRibbon({
      samples: rectangular ? 4 * EDGE - 3 : border.verts.length,
      closed: true,
      fans: box.fans,
    })
  )

  // Boxes all live on the same surface, so depth cannot order them reliably;
  // updateLayers() assigns a stable paint order before each render.
  // A baked face texture carries the colour, so the tint is white; the point
  // shape has no texture and keeps the face colour directly (sRGB-encoded).
  const material = canvas
    ? {
        type: 'textured',
        texture: new Texture(gl, canvas, anisotropy),
        tint: [1, 1, 1, 1],
      }
    : {
        type: 'solid',
        color: [
          ...(box.color
            ? box.color.map(linearToSrgb)
            : hexToRgb(canvasColors[canvasTheme].background)),
          1,
        ],
      }

  const faceMesh = new Mesh(gl, { positions, uvs, index })
  faceMesh.material = material
  lineMesh.material = createStrokeMaterial('#000000')

  box.mesh = faceMesh
  box.line = lineMesh
  updateBox(box)
}

export const updateBox = box => {
  const { mesh, line, points } = box

  const positions = mesh.positionArray

  if (box.shape !== 'box') {
    // Face and border: map the subdivided local meshes onto the quadric so both
    // lie on the surface (see createBox). The border loop is the subdivided
    // outline, the same loop the face boundary uses.
    const s = curvatureSizeScale(curvature)
    const [cx, cy, cz] = box.center
    // The size compensation shrinks toward the centre in world space, which
    // would lift vertices off the quadric; project back (same as
    // applyCurvatureScale) so the face stays on the surface at any curvature.
    const fit = ([x, y, z]) =>
      s === 1
        ? [x, y, z]
        : surfacePoint([
            cx + s * (x - cx),
            cy + s * (y - cy),
            cz + s * (z - cz),
          ])
    // Rotation about the centre is a surface spin; this branch rebuilds from
    // the local tessellation (box.points is not read), so the angle is applied
    // to the mapped points. Done before the wobble so the stroke follows the
    // rotated silhouette.
    const spun = pts =>
      box.spin ? pts.map(p => curvatureSpin(p, box.center, box.spin)) : pts
    const face = spun(
      outlinePoints(
        box.shape,
        box.center,
        box.width,
        box.height,
        box.faceMesh.verts
      ).map(fit)
    )
    const loop = spun(
      outlinePoints(
        box.shape,
        box.center,
        box.width,
        box.height,
        box.borderMesh.verts
      ).map(fit)
    )
    // The face's outermost polar ring is the border loop in order, so the same
    // offsets move the face boundary with the stroke: fill and border stay
    // welded and the wobble amplitude stays free of the no-gap cap.
    const offsets = sketchOffsets(loop, box)
    if (offsets) {
      const first = face.length - loop.length
      offsets.forEach((o, i) => {
        face[first + i][0] += o[0]
        face[first + i][1] += o[1]
        face[first + i][2] += o[2]
      })
    }
    face.forEach((q, i) => {
      positions[i * 3] = q[0]
      positions[i * 3 + 1] = q[1]
      positions[i * 3 + 2] = q[2]
    })
    mesh.setPositions(positions)
    // The rendered border loop, kept for handle placement so the handles land on
    // the visible silhouette rather than the coarse outline's chords.
    box.borderPoints = applyOffsets(loop, offsets)
    fillRibbon(line, box.borderPoints, {
      halfWidth: strokeHalf(),
      closed: true,
      fanIndices: box.fans,
    })
    line.material.color = borderColors(box)
    return
  }

  const uvs = mesh.uvArray

  const [p1, p2, p3, p4] = points
  const p1p2 = curve(p1, p2, BOX_PRECISION)
  const p2p3 = curve(p2, p3, BOX_PRECISION)
  const p3p4 = curve(p3, p4, BOX_PRECISION)
  const p4p1 = curve(p4, p1, BOX_PRECISION)

  // Drop the duplicated corner where consecutive edges meet; the ribbon
  // closes the loop itself and fans the four corners.
  const borders = p1p2
    .concat(p2p3.slice(1))
    .concat(p3p4.slice(1))
    .concat(p4p1.slice(1))
  const drawn = applyOffsets(borders, sketchOffsets(borders, box))
  fillRibbon(line, drawn, {
    halfWidth: strokeHalf(),
    closed: true,
    fanIndices: BOX_CORNERS,
  })

  // The face grid interpolates between the wobbled top and bottom edges, so
  // its boundary rows and columns are exactly the stroke centreline.
  const top = drawn.slice(0, EDGE)
  const bottom = [...drawn.slice(2 * EDGE - 2, 3 * EDGE - 2)].reverse()
  for (let i = 0; i < EDGE; i++) {
    const pco = curve(top[i], bottom[i], BOX_PRECISION)
    for (let j = 0; j < EDGE; j++) {
      const [x, y, z] = pco[j]
      const pos = i * EDGE + j
      uvs[pos * 2 + 1] = 1 - i / (EDGE - 1)
      uvs[pos * 2] = 1 - j / (EDGE - 1)
      positions[pos * 3] = x
      positions[pos * 3 + 1] = y
      positions[pos * 3 + 2] = z
    }
  }

  mesh.setPositions(positions)
  mesh.setUVs(uvs)
  line.material.color = borderColors(box)
}

export const addBox = box => {
  createBox(box)
  scene.add(box.mesh)
  scene.add(box.line)
  boxes.push(box)
  updateLayers()
}

export const removeBox = box => {
  scene.remove(box.mesh)
  scene.remove(box.line)
  disposeObject(box.mesh)
  disposeObject(box.line)
  boxes.splice(boxes.indexOf(box), 1)
}

// Recreate the texture/geometry after a style change while keeping the
// box's orientation (its geodesic corner points) intact. The corners are
// rescaled radially from the centre by the new/old width ratio, so a font
// size or text change resizes the box without snapping its rotation.
export const rebuildBox = box => {
  const oldPoints = box.points?.map(point => [...point])
  const oldWidth = box.width
  // The shape the current geometry was built with, not the (possibly just
  // changed) box.shape.
  const oldShape = box.shapeBuilt ?? boxShape(box.shape)
  // A shape change re-derives the outline axis-aligned — the same reset a rect
  // box gets when its corners are rebuilt — so the rotation resets with it.
  if (oldShape !== boxShape(box.shape)) {
    box.spin = 0
  }
  scene.remove(box.mesh)
  scene.remove(box.line)
  disposeObject(box.mesh)
  disposeObject(box.line)
  createBox(box)
  // Rescale the old outline radially when only the size/text changed; a shape
  // change must keep the new outline createBox() just derived.
  if (oldPoints && oldWidth && oldShape === box.shape) {
    const scale = box.width / oldWidth
    const [cx, cy, cz] = box.center
    box.points = oldPoints.map(([x, y, z]) =>
      surfacePoint({
        x: cx + scale * (x - cx),
        y: cy + scale * (y - cy),
        z: cz + scale * (z - cz),
      })
    )
    updateBox(box)
  }
  scene.add(box.mesh)
  scene.add(box.line)
  updateLayers()
}

// Re-bake the boxes whose face, label colour or label font follows the theme
// (no colour/font of their own) after a palette change; boxes with explicit
// colours or fonts keep them.
export const rebuildThemedBoxes = () => {
  boxes.forEach(box => {
    if (!box.color || !box.textColor || !box.font) {
      rebuildBox(box)
    }
  })
}

export const changeBoxText = (box, text) => {
  box.text = text
  rebuildBox(box)
}
