import { xy } from './math'

export const boxes = []
export const links = []

// A sample network that exercises the features a DOT graph can carry, so a
// fresh load (and New) shows off the editor: a spread of node shapes and one
// link per arrowhead style. The six satellites sit on a hexagonal ring around
// the central box, wide enough apart that the labels never collide at the
// default curvature. Colours are linear RGB, kept distinct on both the light
// and dark canvas themes.
const specs = [
  { text: 'Geodetic', uv: [0, 0], color: [0.55, 0.8, 0.35] },
  {
    text: 'Hyperbolic',
    uv: [-2.5, 1.45],
    color: [0.2, 0.55, 0.65],
    shape: 'ellipse',
  },
  {
    text: 'Elliptic',
    uv: [2.5, 1.45],
    color: [0.6, 0.35, 0.85],
    shape: 'circle',
  },
  {
    text: 'Euclidean',
    uv: [0, -2.9],
    color: [0.9, 0.6, 0.2],
    shape: 'hexagon',
  },
  {
    text: 'Curvature',
    uv: [2.5, -1.45],
    color: [0.4, 0.7, 0.9],
    shape: 'diamond',
  },
  {
    text: 'Geodesic',
    uv: [-2.5, -1.45],
    color: [0.95, 0.85, 0.4],
    shape: 'note',
  },
  { text: 'Graphviz', uv: [0, 2.9], color: [0.9, 0.5, 0.5], shape: 'folder' },
]

// One head style per link so all six arrowheads are visible on a fresh load;
// the tails stay plain. Each link joins neighbouring ring positions so the
// edges stay short and none cuts across the central box. Indices refer to the
// specs above.
const sampleLinks = [
  [0, 1, 'arrow'],
  [0, 2, 'open'],
  [0, 3, 'diamond'],
  [1, 6, 'dot'],
  [2, 4, 'box'],
  [5, 3, 'none'],
]

export const resetToDefaults = () => {
  boxes.length = 0
  links.length = 0
  specs.forEach(({ text, uv, color, shape }) => {
    boxes.push({
      text,
      center: xy(uv),
      color: [...color],
      fontSize: 256,
      shape,
    })
  })
  sampleLinks.forEach(([a, b, head]) => {
    links.push({ boxes: [boxes[a], boxes[b]], color: null, head, tail: 'none' })
  })
}

resetToDefaults()
