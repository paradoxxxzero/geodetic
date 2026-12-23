import { xy } from './math'

export const boxes = []
export const links = []

// The default diagram is a molecule — ethanol, C2H6O — so a fresh load (and
// New) opens on something recognisable instead of an abstract sample. Atoms
// are circles labelled with the element's full name; bonds are plain links.
// The layout follows the textbook structural drawing: the C–C–O–H backbone
// runs left to right, the three methyl hydrogens fan around the first carbon
// and the hydroxyl hydrogen trails the oxygen. The whole molecule is kept
// compact (and the font a step below the 256 default) so the outer atoms stay
// near the chart centre, where the hyperbolic foreshortening is gentle and the
// circles never crowd each other's labels. Nodes carry no colour of their
// own: faces and labels follow the canvas theme (see box.js).
const specs = [
  { text: 'Carbon', uv: [-1.5, 0] }, // methyl carbon
  { text: 'Carbon', uv: [0, 0] }, // methylene carbon
  { text: 'Oxygen', uv: [1.5, 0] }, // hydroxyl oxygen
  { text: 'Hydrogen', uv: [3, 0] }, // hydroxyl hydrogen
  { text: 'Hydrogen', uv: [-3, 0] }, // methyl hydrogen, left
  { text: 'Hydrogen', uv: [-1.5, 1.5] }, // methyl hydrogen, above
  { text: 'Hydrogen', uv: [-1.5, -1.5] }, // methyl hydrogen, below
  { text: 'Hydrogen', uv: [0, 1.5] }, // methylene hydrogen, above
  { text: 'Hydrogen', uv: [0, -1.5] }, // methylene hydrogen, below
]

// Molecular bonds are undirected, so every link is plain at both ends. Each
// entry is a pair of bonded atoms; indices refer to the specs above.
const sampleLinks = [
  [0, 1], // C–C
  [1, 2], // C–O
  [2, 3], // O–H (hydroxyl)
  [0, 4], // C–H (methyl)
  [0, 5],
  [0, 6],
  [1, 7], // C–H (methylene)
  [1, 8],
]

export const resetToDefaults = () => {
  boxes.length = 0
  links.length = 0
  specs.forEach(({ text, uv }) => {
    boxes.push({
      text,
      center: xy(uv),
      fontSize: 176,
      shape: 'circle',
    })
  })
  sampleLinks.forEach(([a, b]) => {
    links.push({
      boxes: [boxes[a], boxes[b]],
      color: null,
      head: 'none',
      tail: 'none',
    })
  })
}

resetToDefaults()
