import { xy } from './math'

export const boxes = []
export const links = []

const specs = [
  { text: 'Origin!', uv: [0, 0], color: [0.5, 0.75, 0] },
  // Foo carries an ellipse so the shape feature is visible on a fresh load.
  { text: 'Foo', uv: [0.4, 0.9], color: [0.15, 0.5, 0.6], shape: 'ellipse' },
  { text: 'Bar', uv: [1, -1.5], color: [0.8, 0.5, 0.2] },
  { text: 'Hello World', uv: [-2, -2], color: [0.5, 0, 0.9] },
  { text: '—<>[]^±−÷×', uv: [-1, 2], color: [0.5, 0.7, 0.9] },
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
  // The first sample link carries a head arrow so the per-end arrowhead
  // styles are visible on a fresh load; the rest stay undirected.
  ;[
    [0, 1, 'arrow'],
    [2, 4, 'none'],
    [3, 1, 'none'],
  ].forEach(([a, b, head]) => {
    links.push({ boxes: [boxes[a], boxes[b]], color: null, head, tail: 'none' })
  })
}

resetToDefaults()
