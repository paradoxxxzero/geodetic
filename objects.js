import { gridPosition, xy } from './math'

export const boxes = []
export const links = []

// The default diagram is a molecule — ethanol, C2H6O — so a fresh load (and
// New) opens on something recognisable instead of an abstract sample. Atoms
// are circles labelled with the element's full name; bonds are plain links.
// The atoms carry no coordinates of their own: they start on the same centred
// grid the DOT parser uses for nodes without a pos, and the one-shot force
// layout (triggered on load and by New) settles them into a spread-out
// equilibrium. The font is a step below the 256 default so the circles stay
// compact. Nodes carry no colour of their own: faces and labels follow the
// canvas theme (see box.js).
const specs = [
  { text: 'Carbon' }, // methyl carbon
  { text: 'Carbon' }, // methylene carbon
  { text: 'Oxygen' }, // hydroxyl oxygen
  { text: 'Hydrogen' }, // hydroxyl hydrogen
  { text: 'Hydrogen' }, // methyl hydrogen, left
  { text: 'Hydrogen' }, // methyl hydrogen, above
  { text: 'Hydrogen' }, // methyl hydrogen, below
  { text: 'Hydrogen' }, // methylene hydrogen, above
  { text: 'Hydrogen' }, // methylene hydrogen, below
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
  specs.forEach(({ text }, i) => {
    boxes.push({
      text,
      center: xy(gridPosition(i, specs.length)),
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
