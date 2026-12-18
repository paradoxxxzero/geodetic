# Geodetic

A small experiment (2022) about drawing diagrams on a **hyperbolic plane** —
and, for comparison, on a sphere and on the Euclidean plane. It is a vanilla
JavaScript / [Three.js](https://threejs.org/) sketch built with Vite; there is
no framework and no backend.

## The idea

All three geometries are represented by the same projective quadric, using the
inner product `⟨a, b⟩ = a.x·b.x + a.y·b.y + c·a.z·b.z`:

| Geometry   | Curvature `c`  | Model surface                    |
| ---------- | -------------- | -------------------------------- |
| Hyperbolic | `-1` (default) | `x² + y² − z² = −1`, upper sheet |
| Euclidean  | `0`            | plane `z = 1`                    |
| Spherical  | `1`            | unit sphere                      |

The camera sits at `(0, 0, −0.99)` and looks towards `+z`. That perspective is
the trick: the infinite hyperbolic sheet is compressed into a disk on screen,
giving a Poincaré-disk-like view without ever computing a conformal projection.
Boxes are geodesic quadrilaterals with text textures, links are geodesics, and
translations are built as two reflections in the model (`math.js`).

Geodesics are sampled with `slerp` (spherical), `hlerp` (hyperbolic) or linear
interpolation (Euclidean). On the sphere, grid lines follow the complementary
great-circle arc; in hyperbolic geometry they continue past both endpoints
towards the horizon instead, since a hyperbolic geodesic has no closing arc.

Switching geometry converts each box centre through the chart that `xy()` uses
(`chartOf` / `xy` are inverses), so switching there and back lands on exactly
the same spot. The catalogues `?spheric` and `?euclidean` in the URL select the
starting geometry; the default is hyperbolic.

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
| `V`                      | Cycle curvature: hyperbolic → Euclidean → spherical                              |
| `G` / `S`                | Toggle grid / surface                                                            |
| `F`                      | Toggle fog                                                                       |
| `Alt` + click            | Print the clicked surface point to the console                                   |
| `Ctrl` + `Z`             | Undo (add/edit/delete/style/rotate/curvature)                                    |
| `Ctrl` + `Shift` + `Z`   | Redo                                                                             |

On touch devices, a long press in one of the four screen quadrants performs:
top-left = surface, top-right = grid, bottom-left = camera controls,
bottom-right = curvature. Double-tap adds or edits a box, and the modifier
keys have no touch equivalent (the drag sensitivity is fixed).

## Editor UI

The floating toolbar has groups for box/link editing, undo/redo, geometry
(grid, surface, fog, curvature), file actions and the two theme toggles. The
`?` button lists shortcuts. When something is selected, an inspector panel
appears on the right with the box text, colour and font size, plus a link
colour (applied to selected links, or to all links when none is selected).

The UI theme follows `prefers-color-scheme` on first load; the UI and canvas
themes can then be toggled independently and are remembered in local storage.
Edits are autosaved locally, and **Save** / **Open** exchange JSON diagrams while
**PNG** exports the current canvas as an image. **New** restores the sample
diagram. Undo/redo covers diagram edits (not view-only toggles).

## Code map

- `math.js` — the model, translations/rotations, geodesics and chart conversions
- `surface.js`, `grid.js` — the backdrop and coordinate lines
- `box.js`, `link.js` — geodesic geometry, updated in place each render
- `objects.js` — the five demo boxes and three links
- `render.js`, `main.js` — Three.js setup, scene lifecycle, resize handling
- `interact.js` — pointer, touch and keyboard interaction
- `ui.js`, `actions.js` — floating toolbar/inspector and the commands they call
- `state.js`, `history.js` — serialization, undo/redo, autosave and file IO
- `theme.js` — UI/canvas themes and independent toggles
- `dialog.js` — in-page text prompt replacing `window.prompt`
- `dispose.js` — releases GPU resources when objects are removed or rebuilt
