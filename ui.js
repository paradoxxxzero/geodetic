// Compact floating toolbar + selection inspector + help/shortcuts.
import { boxes, links } from './objects'
import { curvature } from './math'
import {
  onSelectionChange,
  applyCanvasTheme,
  render,
  getMode,
  setMode,
  resetCamera,
  getPostStrength,
  setPostStrength,
} from './render'
import { record, canUndo, canRedo } from './history'
import { rebuildBox } from './box'
import {
  CANVAS_THEMES,
  canvasColors,
  canvasTheme,
  canvasStyle,
  canvasFont,
  setCanvasStyle,
  toggleUiTheme,
  toggleCanvasTheme,
} from './theme'
import {
  rgbHex,
  addBoxCentered,
  deleteSelected,
  linkSelected,
  unlinkSelected,
  centerDiagram,
  resetSettings,
  cycleCurvature,
  setCurvatureValue,
  cycleSurfaceGrid,
  surfaceGridLabel,
  changeGridSpacing,
  changeLineWidth,
  setBoxColor,
  setBoxFontSize,
  previewScaleAllBoxes,
  commitBoxScale,
  setBoxShape,
  setBoxFont,
  resetBoxStyle,
  setLinkColor,
  setLinkLabel,
  setLinkArrowEnd,
  undoAction,
  redoAction,
  newDiagram,
  saveDiagram,
  downloadDotText,
  applyDotText,
  loadDiagram,
  exportImage,
  duplicateSelected,
  alignSelected,
  distributeSelected,
} from './actions'
import { toDot } from './dot'
import { getGridEnabled, getGridSpacing, getSurfaceShading } from './surface'
import { getLineWidth } from './lines'
import { ARROW_STYLES, arrowStyle } from './arrow'
import { BOX_SHAPES, boxShape } from './shapes'
import { FONTS } from './fonts'
import {
  toggleForce,
  toggleForcePersistent,
  isForceRunning,
  getForceStrength,
  setForceStrength,
} from './force'

const el = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) {
    node.className = className
  }
  if (text !== undefined) {
    node.textContent = text
  }
  return node
}

const button = (label, title, onClick) => {
  const node = el('button', 'tool-btn', label)
  node.type = 'button'
  node.title = title
  node.addEventListener('click', onClick)
  return node
}

const separator = () => el('span', 'tool-sep')

let toastTimer = null
const toast = message => {
  let node = document.getElementById('geodetic-toast')
  if (!node) {
    node = el('div', 'toast')
    node.id = 'geodetic-toast'
    document.body.append(node)
  }
  node.textContent = message
  node.classList.add('visible')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => node.classList.remove('visible'), 2000)
}

// The DOT source editor: shows the current diagram as Graphviz DOT, lets the
// user edit or paste it, and applies it back to the diagram. The toolbar's DOT
// button opens this editor; downloading the text lives here too.
const openDotEditor = () => {
  const overlay = el('div', 'dialog-overlay')
  const panel = el('div', 'dialog dot-editor')

  const hint = el('label', null, 'Graphviz DOT — edit or paste, then apply.')
  const textarea = el('textarea')
  textarea.value = toDot()
  textarea.spellcheck = false
  const error = el('div', 'dot-error')
  error.hidden = true

  const buttons = el('div', 'dialog-buttons')
  const applyButton = el('button', null, 'Apply')
  const downloadButton = el('button', null, 'Download')
  const cancelButton = el('button', null, 'Cancel')
  for (const b of [applyButton, downloadButton, cancelButton]) {
    b.type = 'button'
  }

  const close = () => {
    document.removeEventListener('keydown', onKey, true)
    overlay.remove()
  }
  const onKey = event => {
    // App shortcuts must not fire while typing, but the textarea's native
    // editing (including newlines) still has to work.
    event.stopPropagation()
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  applyButton.addEventListener('click', () => {
    const problem = applyDotText(textarea.value)
    if (problem) {
      error.textContent = problem
      error.hidden = false
    } else {
      close()
      toast('Diagram applied')
    }
  })
  downloadButton.addEventListener('click', () => {
    downloadDotText(textarea.value)
    toast('DOT exported')
  })
  cancelButton.addEventListener('click', close)

  buttons.append(applyButton, downloadButton, cancelButton)
  panel.append(hint, textarea, error, buttons)
  overlay.append(panel)
  document.body.append(overlay)
  document.addEventListener('keydown', onKey, true)
  textarea.focus()
}

export const initUi = () => {
  const toolbar = el('div', 'toolbar')
  toolbar.id = 'geodetic-toolbar'

  const curvatureButton = button(
    'H',
    'Curvature: hyperbolic — click to cycle',
    cycleCurvature
  )
  // Quick controls the bottom touch bar also carries: tagged so the toolbar
  // copy hides on touch devices (see style.css), leaving one visible copy.
  curvatureButton.dataset.quick = 'curvature'
  const uiButton = button('UI', 'Toggle interface theme', () => {
    toggleUiTheme()
    refresh()
  })
  const canvasButton = button('Canvas', 'Toggle canvas theme', () => {
    toggleCanvasTheme()
    applyCanvasTheme()
    render()
    refresh()
  })
  // Canvas palette picker; the Canvas button flips the light/dark variation
  // of whichever style is chosen.
  const styleSelect = el('select', 'tool-select')
  styleSelect.title = 'Canvas palette'
  CANVAS_THEMES.forEach(({ value, label }) => {
    const option = el('option', null, label)
    option.value = value
    styleSelect.append(option)
  })
  styleSelect.addEventListener('change', () => {
    setCanvasStyle(styleSelect.value)
    applyCanvasTheme()
    render()
    refresh()
  })
  const undoButton = button('Undo', 'Undo (history)', undoAction)
  const redoButton = button('Redo', 'Redo (history)', redoAction)
  // Interaction modes: view (rotate the diagram, the default), edit
  // (select/manipulate), nav (camera orbit/zoom).
  const modeDefs = [
    ['view', 'View', 'View mode (1): drag rotates the diagram in its plane'],
    ['edit', 'Edit', 'Edit mode (2): select and move boxes, marquee, link'],
    ['nav', 'Nav', 'Navigate mode (3 / c): orbit, pan and zoom the camera'],
  ]
  const modeButtons = modeDefs.map(([value, label, title]) => {
    const node = button(label, title, () => {
      setMode(value)
      refresh()
    })
    node.dataset.mode = value
    return node
  })
  const recenterButton = button(
    'Home',
    'Recenter the view and centre the diagram at the origin',
    () => {
      centerDiagram()
      resetCamera()
    }
  )
  const resetButton = button(
    'Reset',
    'Reset all settings to their defaults (the diagram is kept)',
    () => {
      resetSettings()
      refresh()
    }
  )
  // Short press runs the one-shot layout pass; a long press (hold) enables it
  // persistently until pressed again. The hold is detected with a timer rather
  // than by measuring the click: on touch a long-press never produces a click
  // (the browser treats it as a gesture and fires its native haptic/callout),
  // so a click-duration check never ran on mobile.
  const forceButton = el('button', 'tool-btn', 'Force')
  forceButton.type = 'button'
  // Take the touch gesture over completely. The toolbar is touch-action:pan-x
  // on narrow screens, so a press here is still eligible for the browser's
  // native long-press takeover: it fires the haptic and a pointercancel that
  // would wipe the hold timer below before it ever reaches the threshold.
  // touch-action:none keeps the pointer alive so the timer can fire.
  forceButton.style.touchAction = 'none'
  forceButton.title =
    'Force-directed layout (o): animate to equilibrium; hold to keep it running until pressed again'
  const FORCE_HOLD_MS = 500
  let forceHoldTimer = 0
  let forceLongPress = false
  const clearForceHold = () => {
    if (forceHoldTimer) {
      clearTimeout(forceHoldTimer)
      forceHoldTimer = 0
    }
  }
  forceButton.addEventListener('pointerdown', () => {
    forceLongPress = false
    clearForceHold()
    forceHoldTimer = setTimeout(() => {
      forceLongPress = true
      toggleForcePersistent()
    }, FORCE_HOLD_MS)
  })
  forceButton.addEventListener('pointerup', () => {
    clearForceHold()
    if (!forceLongPress) {
      toggleForce()
    }
    forceLongPress = false
  })
  const cancelForceHold = () => {
    clearForceHold()
    forceLongPress = false
  }
  forceButton.addEventListener('pointercancel', cancelForceHold)
  // A mouse/pen leaving the button cancels the press. On touch the finger is
  // implicitly captured and imprecise, so a stray pointerleave as it drifts
  // must not wipe a hold that is legitimately running.
  forceButton.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'touch') {
      cancelForceHold()
    }
  })
  // Keyboard activation (Enter/Space) reports a click with detail 0.
  forceButton.addEventListener('click', event => {
    if (event.detail === 0) {
      toggleForce()
    }
  })
  // A hold must not pop the touch context menu over the button.
  forceButton.addEventListener('contextmenu', event => event.preventDefault())
  const dupButton = button(
    'Dup',
    'Duplicate selected (Ctrl+D)',
    duplicateSelected
  )
  // Diagram editing actions. Tagged quick: on touch devices the toolbar copy
  // hides and the bottom bar carries them behind its Edit toggle instead.
  const addBtn = button('Add', 'Add a box at the centre', addBoxCentered)
  const delBtn = button(
    'Del',
    'Delete selected boxes and links',
    deleteSelected
  )
  const linkBtn = button('Link', 'Link all selected boxes', linkSelected)
  const unlinkBtn = button('Unlink', 'Unlink selected boxes', unlinkSelected)
  const editingButtons = [addBtn, delBtn, linkBtn, unlinkBtn, dupButton]
  editingButtons.forEach(node => {
    node.dataset.quick = 'editing'
  })

  // Slider controls. On wide screens they sit inline in the toolbar; on narrow
  // screens the toolbar scrolls horizontally and an inline slider fights that
  // scroll for the same horizontal drag, so each slider collapses into a
  // trigger button that opens a popover with a vertical slider instead.
  const popovers = []
  const closePopovers = () => popovers.forEach(node => (node.hidden = true))

  const positionPopover = (popover, trigger) => {
    const rect = trigger.getBoundingClientRect()
    popover.style.top = `${rect.bottom + 8}px`
    const width = popover.offsetWidth || 96
    popover.style.left = `${Math.min(
      Math.max(8, rect.left + rect.width / 2 - width / 2),
      window.innerWidth - width - 8
    )}px`
  }

  const sliderControl = ({
    label,
    title,
    min,
    max,
    step,
    value,
    format,
    onInput,
    onValueClick,
    onGestureStart,
    onGestureEnd,
    ticks,
  }) => {
    const makeSlider = vertical => {
      const slider = el('input')
      slider.type = 'range'
      slider.min = min
      slider.max = max
      slider.step = step
      slider.title = title
      slider.value = value
      slider.className = vertical ? 'tool-slider vertical' : 'tool-slider'
      slider.addEventListener('input', () => onInput(Number(slider.value)))
      // onGestureStart/onGestureEnd mark the beginning/end of a drag or key
      // press so a control can record one undo step per gesture and commit a
      // live preview when the gesture ends.
      if (onGestureStart) {
        slider.addEventListener('pointerdown', onGestureStart)
        slider.addEventListener('keydown', e => {
          if (!e.repeat) onGestureStart()
        })
      }
      if (onGestureEnd) {
        slider.addEventListener('pointerup', onGestureEnd)
        slider.addEventListener('pointercancel', onGestureEnd)
        slider.addEventListener('keyup', onGestureEnd)
      }
      return slider
    }

    const slider = makeSlider(false)
    // Inline mini label so the bare sliders are tellable apart on wide screens
    // (the mobile trigger already carries the same label).
    const labelEl = el('span', 'tool-mini-label', label)
    const valueEl = el('span', 'tool-value', format(value))
    if (onValueClick) {
      valueEl.title = onValueClick.title
      valueEl.addEventListener('click', onValueClick.fn)
    }

    // Inline control: the bare slider, or a gauge (slider + tick scale) when
    // the slider has canonical marks.
    let control = slider
    if (ticks) {
      const gauge = el('div', 'tool-gauge')
      gauge.append(slider)
      const tickRow = el('div', 'tool-ticks')
      ticks.forEach(([mark, text]) => {
        const tick = el('span', 'tool-tick', text)
        tick.style.left = `${((mark - Number(min)) / (Number(max) - Number(min))) * 100}%`
        tickRow.append(tick)
      })
      gauge.append(tickRow)
      control = gauge
    }

    // Mobile: a trigger button plus a popover holding the vertical slider.
    const trigger = el('button', 'tool-btn slider-trigger')
    trigger.type = 'button'
    trigger.title = title
    const triggerValue = el('span', 'slider-trigger-value', format(value))
    trigger.append(el('span', 'slider-trigger-label', label), triggerValue)

    const popover = el('div', 'slider-popover')
    popover.hidden = true
    const popSlider = makeSlider(true)
    const popBody = el('div', 'slider-popover-body')
    popBody.append(popSlider)
    if (ticks) {
      const tickCol = el('div', 'tool-ticks vertical-ticks')
      ticks.forEach(([mark, text]) => {
        const tick = el('span', 'tool-tick', text)
        const fraction = (mark - Number(min)) / (Number(max) - Number(min))
        tick.style.top = `${(1 - fraction) * 100}%`
        tickCol.append(tick)
      })
      popBody.append(tickCol)
    }
    const popValue = el('span', 'tool-value', format(value))
    if (onValueClick) {
      popValue.title = onValueClick.title
      popValue.addEventListener('click', onValueClick.fn)
    }
    popover.append(popBody, popValue)

    trigger.addEventListener('click', () => {
      const willOpen = popover.hidden
      closePopovers()
      popover.hidden = !willOpen
      if (!popover.hidden) positionPopover(popover, trigger)
    })
    popovers.push(popover)

    // The toolbar wraps on narrow desktops; group a slider with its label,
    // readout and mobile trigger so a wrap never splits them onto separate
    // lines.
    const group = el('div', 'tool-slider-group')
    group.append(labelEl, control, valueEl, trigger)

    const sync = next => {
      const text = format(next)
      if (document.activeElement !== slider) slider.value = String(next)
      if (document.activeElement !== popSlider) popSlider.value = String(next)
      valueEl.textContent = text
      triggerValue.textContent = text
      popValue.textContent = text
    }

    return { group, popover, sync }
  }

  const curvControl = sliderControl({
    label: 'k',
    title: 'Curvature (also mouse wheel or pinch)',
    min: '-5',
    max: '5',
    step: '0.01',
    value: curvature,
    format: value => value.toFixed(2),
    onInput: value => setCurvatureValue(value),
    ticks: [
      [-1, 'H'],
      [0, 'E'],
      [1, 'S'],
    ],
  })
  // Global box-size scale: dragging scales every box relative to the current
  // sizes; the readout is the cumulative factor. One undo step per drag. The
  // drag runs a cheap geometry-only preview; releasing re-rasterises the labels
  // crisply (commitBoxScale).
  let scaleLast = 1
  let scaleRecordPending = false
  let scaleDirty = false
  const scaleControl = sliderControl({
    label: 'Scale',
    title: 'Scale every box — drag to grow or shrink the whole diagram',
    min: '0.25',
    max: '4',
    step: '0.01',
    value: 1,
    format: value => `${value.toFixed(2)}×`,
    onInput: value => {
      // Keep the readout tracking the drag live; sync() skips the focused
      // slider, so it never fights the in-progress gesture.
      scaleControl.sync(value)
      const factor = value / scaleLast
      scaleLast = value
      if (Math.abs(factor - 1) > 1e-6) {
        if (scaleRecordPending) {
          record()
          scaleRecordPending = false
        }
        previewScaleAllBoxes(factor)
        // Scaling also scales the global stroke width; keep the Width readout
        // tracking it live (sync() skips the focused slider mid-drag).
        widthControl.sync(getLineWidth())
        scaleDirty = true
      }
    },
    onGestureStart: () => {
      scaleRecordPending = true
    },
    onGestureEnd: () => {
      if (scaleDirty) {
        scaleDirty = false
        commitBoxScale()
      }
    },
  })
  // Grid spacing: the slider shows the effective spacing, which follows the
  // curvature until pinned. Dragging pins it; clicking the readout un-pins.
  const spacingControl = sliderControl({
    label: 'Spacing',
    title:
      'Grid spacing in chart units — drag to pin, follows curvature until then',
    min: '0.05',
    max: '4',
    step: '0.01',
    value: getGridSpacing(),
    format: value => value.toFixed(2),
    onInput: value => changeGridSpacing(value),
    onValueClick: {
      title: 'Grid spacing — click to follow the curvature again',
      fn: () => changeGridSpacing(getGridSpacing(), true),
    },
  })
  // Stroke width in world units: the ribbons scale with zoom like the
  // geometry they outline, so this is a size on the surface, not on screen.
  const widthControl = sliderControl({
    label: 'Width',
    title: 'Stroke width in world units (links and box borders)',
    min: '0.002',
    max: '0.05',
    step: '0.001',
    value: getLineWidth(),
    format: value => value.toFixed(3),
    onInput: value => changeLineWidth(value),
  })
  // Overall strength of the themed signature effects: post-process bloom /
  // scanline / vignette, or the hand-drawn wobble on grid paper; 1 is the
  // per-style default.
  const strengthControl = sliderControl({
    label: 'FX',
    title:
      'Effect strength (bloom / scanline / vignette; sketch wobble on grid paper)',
    min: '0',
    max: '2',
    step: '0.05',
    value: getPostStrength(),
    format: value => value.toFixed(2),
    onInput: value => setPostStrength(value),
  })
  // Strength of the force layout: scales the repulsion, link springs and
  // centering that drive the simulation; 1 is the tuned default.
  const forceControl = sliderControl({
    label: 'Force',
    title: 'Force layout strength — how hard the layout pushes boxes apart',
    min: '0',
    max: '3',
    step: '0.05',
    value: getForceStrength(),
    format: value => value.toFixed(2),
    onInput: value => {
      // Unlike the other sliders, setForceStrength does not render, so sync
      // the readout by hand; sync() skips the focused slider mid-drag.
      forceControl.sync(value)
      setForceStrength(value)
    },
  })

  // One button cycling surface / grid / both / none (the g / s keys still
  // toggle each independently). Tagged quick so the touch bar carries it.
  const surfaceGridButton = button(
    surfaceGridLabel(),
    'Cycle surface / grid / both / none',
    () => {
      cycleSurfaceGrid()
      refresh()
    }
  )
  surfaceGridButton.dataset.quick = 'surfacegrid'

  const fileInput = el('input')
  fileInput.type = 'file'
  fileInput.accept = '.json,application/json,.dot,.gv,text/vnd.graphviz'
  fileInput.hidden = true
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0]
    if (file) {
      toast(
        (await loadDiagram(file))
          ? `Loaded ${file.name}`
          : 'Could not load that diagram'
      )
    }
    fileInput.value = ''
  })

  // Thematic groups, left to right: diagram editing, navigation, visual
  // tweaks, import/export, then the help button.
  toolbar.append(
    // Diagram editing: build the graph, history, layout and curvature.
    addBtn,
    delBtn,
    linkBtn,
    unlinkBtn,
    dupButton,
    undoButton,
    redoButton,
    forceButton,
    forceControl.group,
    curvatureButton,
    curvControl.group,
    scaleControl.group,
    separator(),
    // Navigation: interaction modes, recentering and settings reset.
    ...modeButtons,
    recenterButton,
    resetButton,
    separator(),
    // Visual tweaks: surface/grid, stroke and effect sliders, palettes.
    surfaceGridButton,
    spacingControl.group,
    widthControl.group,
    strengthControl.group,
    uiButton,
    styleSelect,
    canvasButton,
    separator(),
    // Import / export.
    button('New', 'Restore the sample diagram', () => {
      newDiagram()
      toast('New diagram')
    }),
    button('Save', 'Download the diagram as JSON', () => {
      saveDiagram()
      toast('Diagram saved')
    }),
    button('DOT', 'Edit the diagram as Graphviz DOT', openDotEditor),
    button('Open', 'Load a diagram from a JSON or DOT file', () =>
      fileInput.click()
    ),
    button('PNG', 'Export the canvas as a PNG image', () => {
      exportImage()
      toast('PNG exported')
    }),
    separator(),
    button('?', 'Show keyboard and touch shortcuts', () => {
      help.hidden = !help.hidden
    })
  )

  const panel = el('div', 'panel inspector')
  panel.id = 'geodetic-inspector'
  // The title doubles as a collapse toggle: on phones the sheet would cover
  // the diagram, so it starts collapsed to a summary bar.
  const panelTitle = el('div', 'panel-title')
  const panelTitleText = el('span', null, 'Selection')
  const collapseButton = el('button', 'tool-btn mini', '▾')
  collapseButton.type = 'button'
  collapseButton.title = 'Collapse or expand the selection panel'
  collapseButton.addEventListener('click', () => {
    const collapsed = panel.classList.toggle('collapsed')
    collapseButton.textContent = collapsed ? '▸' : '▾'
  })
  panelTitle.append(panelTitleText, collapseButton)
  if (window.matchMedia('(max-width: 700px)').matches) {
    panel.classList.add('collapsed')
    collapseButton.textContent = '▸'
  }
  const textRow = el('div', 'field-row')
  const textInput = el('input')
  textInput.type = 'text'
  textInput.title = 'Box text'
  textInput.addEventListener('change', () => {
    const box = boxes.find(box => box.selected)
    if (box && textInput.value && textInput.value !== box.text) {
      record()
      box.text = textInput.value
      rebuildBox(box)
      render()
    }
  })
  textRow.append(el('label', null, 'Text'), textInput)

  const colorRow = el('div', 'field-row')
  const colorInput = el('input')
  colorInput.type = 'color'
  colorInput.addEventListener('change', () => setBoxColor(colorInput.value))
  colorRow.append(el('label', null, 'Box'), colorInput)

  const sizeRow = el('div', 'field-row')
  const sizeInput = el('input')
  sizeInput.type = 'range'
  sizeInput.min = '128'
  sizeInput.max = '512'
  sizeInput.step = '16'
  const sizeValue = el('span', 'field-value', '256')
  sizeInput.addEventListener('change', () => setBoxFontSize(sizeInput.value))
  sizeInput.addEventListener('input', () => {
    sizeValue.textContent = sizeInput.value
  })
  sizeRow.append(el('label', null, 'Size'), sizeInput, sizeValue)

  const shapeRow = el('div', 'field-row')
  const shapeSelect = el('select', 'tool-select')
  shapeSelect.title = 'Box shape'
  BOX_SHAPES.forEach(({ value, label }) => {
    const option = el('option', null, label)
    option.value = value
    shapeSelect.append(option)
  })
  shapeSelect.addEventListener('change', () => setBoxShape(shapeSelect.value))
  shapeRow.append(el('label', null, 'Shape'), shapeSelect)

  const fontRow = el('div', 'field-row')
  const fontSelect = el('select', 'tool-select')
  fontSelect.title = 'Label font'
  FONTS.forEach(({ value, label }) => {
    const option = el('option', null, label)
    option.value = value
    fontSelect.append(option)
  })
  fontSelect.addEventListener('change', () => setBoxFont(fontSelect.value))
  fontRow.append(el('label', null, 'Font'), fontSelect)

  // Drop the custom colour / font / size / shape back to the theme defaults.
  const resetRow = el('div', 'field-row')
  const resetStyleButton = el('button', 'tool-btn mini', 'Reset style')
  resetStyleButton.type = 'button'
  resetStyleButton.title =
    'Remove the defined colour and all custom style (back to the theme)'
  resetStyleButton.addEventListener('click', resetBoxStyle)
  resetRow.append(resetStyleButton)

  const linkRow = el('div', 'field-row')
  const linkInput = el('input')
  linkInput.type = 'color'
  linkInput.addEventListener('change', () => setLinkColor(linkInput.value))
  linkRow.append(el('label', null, 'Link'), linkInput)

  const linkLabelRow = el('div', 'field-row')
  const linkLabelInput = el('input')
  linkLabelInput.type = 'text'
  linkLabelInput.title = 'Label drawn at the middle of the link'
  linkLabelInput.addEventListener('change', () =>
    setLinkLabel(linkLabelInput.value)
  )
  linkLabelRow.append(el('label', null, 'Label'), linkLabelInput)

  // One row per link end: the arrowhead style is independent at the start
  // (boxes[0]) and the end (boxes[1]).
  const makeArrowSelect = (end, title) => {
    const select = el('select', 'tool-select')
    select.title = title
    ARROW_STYLES.forEach(({ value, label }) => {
      const option = el('option', null, label)
      option.value = value
      select.append(option)
    })
    select.addEventListener('change', () => setLinkArrowEnd(end, select.value))
    return select
  }
  const tailRow = el('div', 'field-row')
  const tailSelect = makeArrowSelect('tail', 'Arrowhead at the start box')
  tailRow.append(el('label', null, 'Start'), tailSelect)
  const headRow = el('div', 'field-row')
  const headSelect = makeArrowSelect('head', 'Arrowhead at the end box')
  headRow.append(el('label', null, 'End'), headSelect)

  // Align / distribute act on the selection in screen space.
  const arrangeRow = el('div', 'field-row arrange-row')
  const arrangeButtons = el('div', 'arrange-buttons')
  const addArrange = (label, title, onClick) => {
    const b = el('button', 'tool-btn mini', label)
    b.type = 'button'
    b.title = title
    b.addEventListener('click', onClick)
    arrangeButtons.append(b)
  }
  addArrange('L', 'Align left', () => alignSelected('left'))
  addArrange('C', 'Align horizontal centres', () => alignSelected('hcenter'))
  addArrange('R', 'Align right', () => alignSelected('right'))
  addArrange('T', 'Align top', () => alignSelected('top'))
  addArrange('M', 'Align vertical middles', () => alignSelected('vmiddle'))
  addArrange('B', 'Align bottom', () => alignSelected('bottom'))
  addArrange('⇔', 'Distribute horizontally', () => distributeSelected('h'))
  addArrange('⇕', 'Distribute vertically', () => distributeSelected('v'))
  arrangeRow.append(el('label', null, 'Arrange'), arrangeButtons)

  panel.append(
    panelTitle,
    textRow,
    colorRow,
    sizeRow,
    shapeRow,
    fontRow,
    resetRow,
    linkRow,
    linkLabelRow,
    tailRow,
    headRow,
    arrangeRow
  )

  const help = el('div', 'panel help')
  help.id = 'geodetic-help'
  help.hidden = true
  help.innerHTML = `
    <div class="panel-title">Shortcuts</div>
    <p><b>Modes</b> <b>1</b> view &nbsp; <b>2</b> edit &nbsp; <b>3</b>/<b>c</b> nav</p>
    <p>Dragging a <b>box</b> moves it in every mode; the <b>empty-space</b>
    drag follows the mode</p>
    <p><b>Edit</b> empty drag marquee-selects &nbsp; <b>View</b> empty drag
    rotates the diagram</p>
    <p><b>Nav</b> camera orbit / pan / zoom</p>
    <p><b>Force / o</b> force-directed layout: boxes glide to equilibrium on
    the surface; hold Force to keep it running until pressed again</p>
    <p><b>Drag</b> move &nbsp; <b>Ctrl</b> fine &nbsp; <b>Alt</b> finer</p>
    <p><b>Middle / right drag</b> or <b>Space+drag</b> pan &nbsp; <b>c</b> nav</p>
    <p><b>Drag empty space</b> marquee-select &nbsp; <b>Shift</b> add</p>
    <p><b>Shift+drag</b> from a box to link it</p>
    <p><b>Click</b> select &nbsp; <b>Shift</b> add &nbsp; <b>Ctrl</b> toggle</p>
    <p><b>Double-click</b> add or edit a box</p>
    <p><b>Align / arrange</b> in the inspector works on screen; overlapping
    boxes are spread apart</p>
    <p><b>Collision</b> boxes refuse to overlap: drops, resizes and adds
    spread them apart, and the force layout keeps them apart</p>
    <p><b>Arrows</b> nudge &nbsp; <b>[ / ]</b> resize</p>
    <p><b>A</b> all &nbsp; <b>Esc</b> none &nbsp; <b>Del</b> remove</p>
    <p><b>Ctrl+D</b> duplicate &nbsp; <b>Ctrl+C/V</b> copy / paste</p>
    <p><b>L / U</b> link / unlink &nbsp; <b>R</b> reset orientation</p>
    <p><b>C / Nav</b> orbit-pan-zoom &nbsp; <b>Home</b> recenter &amp; centre
    the diagram</p>
    <p><b>V</b> cycle curvature &nbsp; <b>Wheel / pinch</b> curvature (-5…5)</p>
    <p><b>G / S / F</b> grid / surface / fog &nbsp; grid spacing: drag the
    slider to pin it, click its value to follow the curvature</p>
    <p><b>Ctrl+Z / Ctrl+Shift+Z</b> undo / redo</p>
    <p>Touch: the bottom bar holds the quick controls (curvature, grid,
    surface, mode); <b>Edit</b> reveals the diagram editing actions.</p>`

  const refresh = () => {
    const chosenBoxes = boxes.filter(box => box.selected)
    const chosenLinks = links.filter(link => link.selected)
    panel.hidden = !chosenBoxes.length && !chosenLinks.length

    panelTitleText.textContent = `${chosenBoxes.length} box${
      chosenBoxes.length === 1 ? '' : 'es'
    }, ${chosenLinks.length} link${chosenLinks.length === 1 ? '' : 's'}`
    // The inspector only shows the fields the selection can use: box rows
    // (text, colour, size) for boxes, link rows (colour, label, arrowheads)
    // for links; a mixed selection shows both groups.
    const hasBoxes = chosenBoxes.length > 0
    const hasLinks = chosenLinks.length > 0
    textRow.hidden = !hasBoxes
    colorRow.hidden = !hasBoxes
    sizeRow.hidden = !hasBoxes
    shapeRow.hidden = !hasBoxes
    fontRow.hidden = !hasBoxes
    linkRow.hidden = !hasLinks
    linkLabelRow.hidden = !hasLinks
    tailRow.hidden = !hasLinks
    headRow.hidden = !hasLinks
    // Alignment needs something to align against: only useful with 2+ boxes.
    arrangeRow.hidden = chosenBoxes.length < 2
    if (document.activeElement !== textInput) {
      textInput.value = chosenBoxes.length === 1 ? chosenBoxes[0].text : ''
      textInput.disabled = chosenBoxes.length !== 1
    }
    if (chosenBoxes.length && document.activeElement !== colorInput) {
      colorInput.value = rgbHex(
        chosenBoxes[0].color ?? canvasColors[canvasTheme].background
      )
    }
    if (chosenBoxes.length && document.activeElement !== sizeInput) {
      sizeInput.value = String(chosenBoxes[0].fontSize ?? 256)
      sizeValue.textContent = sizeInput.value
    }
    if (document.activeElement !== shapeSelect) {
      shapeSelect.value = boxShape(chosenBoxes[0]?.shape ?? 'box')
    }
    shapeSelect.disabled = !hasBoxes
    if (document.activeElement !== fontSelect) {
      fontSelect.value = chosenBoxes[0]?.font ?? canvasFont()
    }
    fontSelect.disabled = !hasBoxes
    if (document.activeElement !== linkInput) {
      linkInput.value = rgbHex(
        chosenLinks[0]?.color ?? canvasColors[canvasTheme].line
      )
    }
    if (document.activeElement !== linkLabelInput) {
      linkLabelInput.value = chosenLinks[0]?.label ?? ''
    }
    linkLabelInput.disabled = !chosenLinks.length
    if (document.activeElement !== tailSelect) {
      tailSelect.value = arrowStyle(chosenLinks[0]?.tail ?? 'none')
    }
    if (document.activeElement !== headSelect) {
      headSelect.value = arrowStyle(chosenLinks[0]?.head ?? 'none')
    }
    tailSelect.disabled = !chosenLinks.length
    headSelect.disabled = !chosenLinks.length

    curvControl.sync(curvature)
    spacingControl.sync(getGridSpacing())
    widthControl.sync(getLineWidth())
    strengthControl.sync(getPostStrength())
    const surfaceGrid = surfaceGridLabel()
    surfaceGridButton.textContent = surfaceGrid
    touchSurfaceGridButton.textContent = surfaceGrid
    const shown = getSurfaceShading() || getGridEnabled()
    surfaceGridButton.classList.toggle('active', shown)
    touchSurfaceGridButton.classList.toggle('active', shown)
    curvatureButton.textContent = [-1, 0, 1].some(
      target => Math.abs(curvature - target) < 0.005
    )
      ? { '-1': 'H', 0: 'E', 1: 'S' }[Math.round(curvature)]
      : 'k'
    curvatureButton.title = `Curvature ${curvature.toFixed(2)} — click to jump to the next canonical value`
    uiButton.textContent = `UI: ${document.documentElement.dataset.uiTheme === 'dark' ? 'D' : 'L'}`
    canvasButton.textContent = `Canvas: ${canvasTheme === 'dark' ? 'D' : 'L'}`
    if (document.activeElement !== styleSelect) {
      styleSelect.value = canvasStyle
    }
    undoButton.disabled = !canUndo()
    redoButton.disabled = !canRedo()
    const current = getMode()
    modeButtons.forEach(node =>
      node.classList.toggle('active', node.dataset.mode === current)
    )
    forceButton.classList.toggle('active', isForceRunning())
  }

  // Bottom bar with the quick controls, visible on touch devices only. The
  // toolbar keeps the same actions for pointer devices; on touch the toolbar
  // copies hide (style.css), so the two bars split the buttons instead of
  // duplicating them.
  const touchBar = el('div', 'touch-bar')
  const touchRow = el('div', 'touch-row')
  touchBar.append(touchRow)
  const touchButton = (label, title, onClick, parent = touchRow) => {
    const b = el('button', 'tool-btn', label)
    b.type = 'button'
    b.title = title
    b.addEventListener('click', onClick)
    parent.append(b)
    return b
  }
  // Pinch already adjusts curvature, so instead of −/+ buttons an Edit toggle
  // reveals the diagram editing actions on a second row.
  const editToggle = touchButton('Edit', 'Show diagram editing actions', () => {
    const open = touchBar.classList.toggle('editing-open')
    editToggle.classList.toggle('active', open)
  })
  touchButton('H/E/S', 'Cycle curvature', cycleCurvature)
  const touchSurfaceGridButton = touchButton(
    surfaceGridLabel(),
    'Cycle surface / grid / both / none',
    () => {
      cycleSurfaceGrid()
      refresh()
    }
  )
  // Touch: cycle through the interaction modes.
  const modeOrder = modeDefs.map(([value]) => value)
  touchButton('Mode', 'Cycle interaction mode', () => {
    const next =
      modeOrder[(modeOrder.indexOf(getMode()) + 1) % modeOrder.length]
    setMode(next)
    refresh()
    toast(`Mode: ${next}`)
  })
  // Editing actions row: hidden until the Edit toggle opens it (style.css).
  const editingRow = el('div', 'touch-row touch-editing')
  touchBar.append(editingRow)
  touchButton('Add', 'Add a box at the centre', addBoxCentered, editingRow)
  touchButton(
    'Del',
    'Delete selected boxes and links',
    deleteSelected,
    editingRow
  )
  touchButton('Link', 'Link all selected boxes', linkSelected, editingRow)
  touchButton('Unlink', 'Unlink selected boxes', unlinkSelected, editingRow)
  touchButton(
    'Dup',
    'Duplicate selected (Ctrl+D)',
    duplicateSelected,
    editingRow
  )

  document.body.append(
    toolbar,
    panel,
    help,
    fileInput,
    touchBar,
    forceControl.popover,
    curvControl.popover,
    scaleControl.popover,
    spacingControl.popover,
    widthControl.popover,
    strengthControl.popover
  )
  // A slider popover closes on an outside tap or Escape; its trigger toggles
  // it. Clicks on the trigger or inside the popover are left alone.
  document.addEventListener('click', event => {
    if (
      !event.target.closest?.('.slider-popover') &&
      !event.target.closest?.('.slider-trigger')
    ) {
      closePopovers()
    }
  })
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      closePopovers()
    }
  })
  onSelectionChange(refresh)
  window.addEventListener('geodetic:mode', refresh)
  window.addEventListener('geodetic:force', refresh)
  // The diagram was replaced (New / load / undo / redo / DOT apply): the scale
  // slider's cumulative factor no longer applies, so reset it to 1×.
  window.addEventListener('geodetic:diagram-replaced', () => {
    scaleLast = 1
    scaleRecordPending = false
    scaleDirty = false
    scaleControl.sync(1)
  })
  refresh()
}
