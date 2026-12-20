# Geodetic

A small experiment (2022) about drawing diagrams on a **hyperbolic plane** —
and, for comparison, on a sphere and on the Euclidean plane. It is a vanilla
JavaScript / [Three.js](https://threejs.org/) sketch built with Vite; there is
no framework and no backend.

## The idea

Curvature is a single **continuous real parameter** `k`, so the plane can morph
through the Euclidean case into both curved extremes (and beyond `±1`). Every
geometry is the same projective quadric,

```
k (x² + y²) + z² = 1        ⟨a, b⟩ = k (a.x·b.x + a.y·b.y) + a.z·b.z
```

with the polar form `⟨·,·⟩` equal to `1` on the surface:

| Geometry   | Curvature `k`           | Model surface                          |
| ---------- | ----------------------- | -------------------------------------- |
| Hyperbolic | `k < 0` (`-1` default)  | `z² − \|k\|(x² + y²) = 1`, upper sheet |
| Euclidean  | `0`                     | plane `z = 1`                          |
| Spherical  | `k > 0` (`1` canonical) | `k(x² + y²) + z² = 1`, upper sheet     |

For `k ≠ 0`, dividing the `x/y` coordinates by `√|k|` lands on the unit
hyperboloid (`k < 0`) or unit sphere (`k > 0`), so the `±1` geodesic algorithms
are reused on the normalised points. `k` is clamped to `[-5, 5]`.

The camera sits at `(0, 0, −0.99)` and looks towards `+z`. That perspective is
the trick: the infinite hyperbolic sheet is compressed into a disk on screen,
giving a Poincaré-disk-like view without ever computing a conformal projection.
Boxes are geodesic quadrilaterals with text textures, links are geodesics, and
translations are built as two reflections in the model (`math.js`).

Geodesics are sampled with `slerp` (spherical), `hlerp` (hyperbolic) or linear
interpolation (Euclidean). The backdrop grid is not sampled geometry: it is
drawn inside the surface shader, with lines at integer multiples of a spacing
parameter in chart coordinates, so it stays aligned with the sheet at every
curvature and costs no extra draw call. Each fragment snaps its view ray onto
the quadric before evaluating the chart, so the grid curves stay smooth
instead of bending at every mesh edge. For `k > 0` the chart only reaches the
upper sheet, so the backdrop samples the whole quadric as a surface of
revolution instead — orbiting the camera shows a closed sphere rather than a
half sphere with a missing bottom.

Switching curvature converts each box centre through the chart that `xy()` uses
(`chartOf` / `xy` are inverses), so switching there and back lands on exactly
the same spot. Because the upper-sheet chart for `k > 0` is only a disk of
radius `1/√k`, a diagram spread further than that is projected onto the disk's
boundary when you move into the spherical range. The catalogues `?spheric` and
`?euclidean` in the URL select the starting geometry; the default is hyperbolic.

## Running

```sh
yarn install
yarn dev        # local dev server
yarn build      # outputs the static site into docs/
yarn preview    # serve the built site
```

`docs/` is a plain static build (GitHub Pages friendly, hence `.nojekyll`).

Quality checks:

```sh
yarn lint       # ESLint (flat config, prettier rules)
yarn format     # Prettier --write
yarn check      # both lint and format check
```

## Controls

A compact floating toolbar covers almost every action; the shortcuts below are
an alternative for common ones:

| Input                    | Action                                                                           |
| ------------------------ | -------------------------------------------------------------------------------- |
| Drag                     | Move the selected boxes, or the whole diagram if nothing is selected             |
| `Ctrl` + drag            | Finer movement                                                                   |
| `Alt` + drag             | Even finer movement                                                              |
| Click                    | Select a box (`Shift` to add, `Ctrl` to toggle); selected boxes are drawn on top |
| `A`                      | Select all boxes                                                                 |
| `Escape`                 | Deselect all                                                                     |
| Double-click empty space | Add a box at that point                                                          |
| Double-click a box       | Edit its text                                                                    |
| `L` / `U`                | Link / unlink all selected boxes                                                 |
| `R`                      | Reset selected boxes' orientation                                                |
| `Delete`                 | Remove selected boxes and their links                                            |
| `C`                      | Toggle between moving the diagram and orbiting the camera                        |
| Mouse wheel              | Adjust curvature continuously (scaled step that crosses zero)                    |
| Pinch                    | Adjust curvature continuously (touch)                                            |
| `V`                      | Cycle curvature: hyperbolic → Euclidean → spherical                              |
| `G` / `S`                | Toggle grid / surface                                                            |
| `F`                      | Toggle fog                                                                       |
| `O`                      | Force-directed layout: animate the boxes to equilibrium on the surface           |
| `Ctrl` + `Z`             | Undo (add/edit/delete/style/rotate/curvature)                                    |
| `Ctrl` + `Shift` + `Z`   | Redo                                                                             |

On touch devices, a long press in one of the four screen quadrants performs:
top-left = surface, top-right = grid, bottom-left = camera controls,
bottom-right = curvature. Double-tap adds or edits a box, and the modifier
keys have no touch equivalent (the drag sensitivity is fixed).

## Editor UI

The floating toolbar has groups for box/link editing, undo/redo, geometry
(grid, surface, fog, curvature), file actions and the two theme toggles. The
curvature group holds a canonical `H`/`E`/`S`-style cycle button plus a slider
(`-5…5`) that sets `k` directly; the mouse wheel and touch pinch adjust the same
parameter with a scaled step. The grid group holds a spacing slider in chart
units: until you drag it the spacing follows the curvature (the spherical chart
is a unit disk, the hyperbolic one is wide), and clicking the readout hands it
back. A stroke-width slider sets the world-space width of every link and box
border, so the lines scale with zoom like the geometry they outline. On narrow
screens the toolbar becomes a single horizontally scrolling row and each slider
collapses into a compact trigger that opens a popover with a vertical slider —
an inline slider there would fight the scroll for the same horizontal drag. The
`?` button lists shortcuts. When something is
selected, an inspector panel appears on the right with the box text, colour,
font size and shape, plus a link colour (applied to selected links, or to all
links when none is selected). Each link end has its own arrowhead dropdown —
none, arrow, open arrow, diamond, dot or box — so the start and the end can be
styled independently; the head is placed just outside the box it points at. The
**Force** button (or `O`) runs a force-directed layout on the surface: pairwise
repulsion spreads the boxes, link springs pull connected boxes towards a rest
length, and a weak pull towards the origin keeps the diagram in view. It
animates until the motion settles, then stops; pressing it again re-runs from
the current arrangement, and a box being dragged is held still while it runs.

The UI theme follows `prefers-color-scheme` on first load; the UI and canvas
themes can then be toggled independently and are remembered in local storage.
Edits are autosaved locally, and **Save** / **Open** exchange JSON diagrams while
**PNG** exports the current canvas as an image. **New** restores the sample
diagram. Undo/redo covers diagram edits (not view-only toggles).

**DOT** exports the diagram as [Graphviz](https://graphviz.org) text and **Open**
also reads it back: every box becomes a node (its text is the `label`, its colour
the node `color`, its chart position the `pos` attribute) and every link an edge.
Undirected links use `--` (or `-> [dir=none]` inside a digraph); directed ones use
`->` with `dir` saying which ends carry an arrow (forward / back / both / none)
and the arrowheads stored as `arrowhead` / `arrowtail`, mapped to and from the
inspector's six styles. Box shapes travel as the node `shape` attribute:
Graphviz names map onto the supported set (box/rectangle/plaintext, ellipse/oval,
circle, triangle, diamond, hexagon, note, folder, tab, point) and unknown shapes
fall back to a plain box. Because `pos` carries the chart coordinates, exporting and re-importing at the
same curvature lands every box back where it was; a DOT file without positions
lays the nodes out on a centred grid. The parser covers the constructs real DOT
files use — strict/digraph/graph headers, subgraphs, edge chains, attribute
lists, default attributes and the three comment styles — so graphs produced by
or for Graphviz load directly. On import it also honours `fillcolor` with
`style=filled` (a box has one face colour, so the fill wins over the border),
`fontcolor` (the label is baked into the face texture in its own colour),
`fontname` (mapped onto the bundled families when recognisable, else the
default), `fontsize` (points, scaled to the editor's px range), the full CSS/X11
colour palette and HSV triples, `graph`/`node`/`edge` defaults, strips
`:port`/`:compass` suffixes from edge endpoints and reduces HTML-like labels to
their text.

## Code map

- `math.js` — the model, translations/rotations, geodesics and chart conversions
- `surface.js` — the backdrop: shaded quadric sheet and coordinate grid in one shader
- `box.js`, `link.js` — geodesic geometry, updated in place each render. A box
  bakes its face and label colours into one texture (material colour white) so
  the label can carry its own `fontcolor`; the face is baked through the sRGB
  encode to keep the look it had when the colour tinted the material
- `fonts.js` — the label fonts, self-hosted from Google Fonts via `@fontsource`
  (latin subset, weight 400) so the app works offline. Canvas only picks a web
  font up once it has loaded and `makeTextTexture()` is synchronous, so
  `main.js` awaits `loadAllFonts()` before the first diagram is built; each box
  carries a `font` (default Inter) that the inspector can change
- `shapes.js` — Graphviz-style box outlines mapped onto the quadric, ear-clipped
  faces and the DOT shape mapping. The local tessellation (outline, corner
  fans, triangles, UVs) is cached per shape name, so boxes that share a shape
  share one triangulation instead of re-running the O(n²) ear clip per box. The
  label texture maps onto the largest square inscribed in the outline (sliding
  vertically so an upward triangle's label sits in its wide base), and onto an
  aspect-correct rectangle for the circle, so the text stays undistorted and
  entirely inside every shape
- `arrow.js` — the six arrowhead styles and the placement maths that walks the
  link geodesic out of the target box (projected onto the box's own plane) so
  each head sits just outside the border it points at
- `ribbon.js` — world-space stroke ribbons: the centreline offset along the
  in-surface perpendicular with round fans at corners/ends, so borders and
  links stay connected at any width and any camera angle
- `lines.js` — shared stroke-width state and material factory; the width is in
  world units (a toolbar slider), so strokes scale with zoom like the geometry
  they outline
- `objects.js` — the default diagram: a central box ringed by six satellites
  covering every node shape and one link per arrowhead style
- `render.js`, `main.js` — Three.js setup, scene lifecycle, resize handling.
  Changing curvature re-embeds the diagram in place (centres converted through
  the old chart, positions rewritten, backdrop re-sampled) rather than tearing
  the scene down, so a wheel/pinch step never re-rasterises text or reallocates
  geometry
- `gestures.js` — the single gesture manager: pointer, touch, wheel and keyboard
  interaction for the canvas, the transform handles and the nav camera, built on
  the Pointer Events API (no gesture library)
- `ui.js`, `actions.js` — floating toolbar/inspector and the commands they call
- `force.js` — the on-surface force-directed layout: geodesic repulsion, link
  springs and centring, relaxed to equilibrium with the toolbar toggle
- `state.js`, `history.js` — serialization, undo/redo, autosave and file IO
- `dot.js` — Graphviz DOT serializer and a hand-rolled parser for import/export;
  the importer maps `fillcolor`/`style`, `fontcolor`, `fontsize`, the full colour
  palette + HSV, defaults, ports and HTML-like labels onto the box/link model
- `theme.js` — UI/canvas themes and independent toggles
- `dialog.js` — in-page text prompt replacing `window.prompt`
- `dispose.js` — releases GPU resources when objects are removed or rebuilt
