// Pure theme state. No Three.js imports here so every module can read it.
const SETTINGS_KEY = 'geodetic.settings'

export let uiTheme = 'light'
export let canvasTheme = 'light'

// Canvas palettes. Every style ships a light and a dark variation; the
// toolbar's style picker chooses one and the Canvas button flips the
// variation. `canvasColors` is the live { light, dark } pair of the selected
// style, so consumers keep reading canvasColors[canvasTheme] as before.
// Each style also carries the label font its nodes fall back to, so a palette
// change re-skins the diagram's typography along with its colours.
export const CANVAS_THEMES = [
  {
    value: 'default',
    label: 'Default',
    font: 'Inter',
    light: {
      background: 0xffffff,
      grid: 0x0099ff,
      surface: 0x0044ff,
      line: 0x000000,
      hover: 0x2f6df6,
    },
    dark: {
      background: 0x10141c,
      grid: 0x4d94ff,
      surface: 0x2255cc,
      line: 0xe6ecf5,
      hover: 0x74a7ff,
    },
  },
  {
    value: 'paper',
    label: 'Grid paper',
    font: 'Caveat',
    light: {
      background: 0xf7f4eb,
      grid: 0x9db8d6,
      // Monochrome sheet: the dome reads as paper rather than a blue planet,
      // sitting neutrally between the cream background and the grid lines.
      surface: 0x858585,
      line: 0x3a3630,
      hover: 0xd97b2f,
    },
    dark: {
      background: 0x23201a,
      grid: 0x718096,
      surface: 0x5d5d5d,
      line: 0xece7da,
      hover: 0xf2a95c,
    },
  },
  {
    value: 'future',
    label: 'Futuristic',
    font: 'Orbitron',
    light: {
      background: 0xedf3f8,
      grid: 0x00b4d8,
      surface: 0x0077b6,
      line: 0x0d2438,
      hover: 0x00c4e0,
    },
    dark: {
      background: 0x03070e,
      grid: 0x00e5ff,
      surface: 0x0b4f7a,
      line: 0xd9f7ff,
      hover: 0x00ffc8,
    },
  },
  {
    value: 'synth',
    label: 'Synthwave',
    font: 'Audiowide',
    light: {
      background: 0xf5eaf8,
      grid: 0xcf6ab8,
      surface: 0x8a4fbf,
      line: 0x3c1e5e,
      hover: 0xff2975,
    },
    dark: {
      background: 0x150a2e,
      grid: 0xff2975,
      surface: 0x6b2fa0,
      line: 0xffd9ec,
      hover: 0x00f0ff,
    },
  },
  {
    value: 'blueprint',
    label: 'Blueprint',
    font: 'Architects Daughter',
    light: {
      background: 0xe9f1fa,
      grid: 0xa3bdd9,
      surface: 0x5588c0,
      line: 0x1c3e6e,
      hover: 0xe0762f,
    },
    dark: {
      background: 0x0d2b4e,
      grid: 0xcfe2f7,
      surface: 0x2a5c94,
      line: 0xf0f7ff,
      hover: 0xffb454,
    },
  },
]

export let canvasStyle = 'default'

const paletteOf = style => {
  const theme = CANVAS_THEMES.find(t => t.value === style) ?? CANVAS_THEMES[0]
  return { light: theme.light, dark: theme.dark }
}

export let canvasColors = paletteOf(canvasStyle)

// The label font the selected style falls back to (see box.js).
export const canvasFont = () =>
  (CANVAS_THEMES.find(t => t.value === canvasStyle) ?? CANVAS_THEMES[0]).font

export const selectionColor = 0xff3b3b

const systemTheme = () =>
  window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

const saveSettings = () => {
  try {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ uiTheme, canvasTheme, canvasStyle })
    )
  } catch {
    // Storage can be disabled; the UI still works for this session.
  }
}

const applyUiTheme = () => {
  document.documentElement.dataset.uiTheme = uiTheme
}

const readSettings = () => {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')
  } catch {
    return {}
  }
}

export const initTheme = () => {
  const saved = readSettings()
  uiTheme = ['dark', 'light'].includes(saved.uiTheme)
    ? saved.uiTheme
    : systemTheme()
  canvasTheme = ['dark', 'light'].includes(saved.canvasTheme)
    ? saved.canvasTheme
    : systemTheme()
  canvasStyle = CANVAS_THEMES.some(t => t.value === saved.canvasStyle)
    ? saved.canvasStyle
    : 'default'
  canvasColors = paletteOf(canvasStyle)
  applyUiTheme()
}

// Drop the saved preference and re-init, so the theme returns to the
// fresh-load default: UI and canvas follow the system colour scheme again and
// the style goes back to Default. The caller applies the canvas colours.
export const resetTheme = () => {
  try {
    localStorage.removeItem(SETTINGS_KEY)
  } catch {
    // Storage can be disabled; the UI still works for this session.
  }
  initTheme()
}

const setUiTheme = theme => {
  uiTheme = theme
  applyUiTheme()
  saveSettings()
}

const setCanvasTheme = theme => {
  canvasTheme = theme
  saveSettings()
}

export const setCanvasStyle = style => {
  canvasStyle = CANVAS_THEMES.some(t => t.value === style) ? style : 'default'
  canvasColors = paletteOf(canvasStyle)
  saveSettings()
}

export const toggleUiTheme = () =>
  setUiTheme(uiTheme === 'dark' ? 'light' : 'dark')

export const toggleCanvasTheme = () =>
  setCanvasTheme(canvasTheme === 'dark' ? 'light' : 'dark')
