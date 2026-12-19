// Pure theme state. No Three.js imports here so every module can read it.
const SETTINGS_KEY = 'geodetic.settings'

export let uiTheme = 'light'
export let canvasTheme = 'light'

export const canvasColors = {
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
}

export const selectionColor = 0xff3b3b

const systemTheme = () =>
  window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

const saveSettings = () => {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ uiTheme, canvasTheme }))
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
  applyUiTheme()
}

export const setUiTheme = theme => {
  uiTheme = theme
  applyUiTheme()
  saveSettings()
}

export const setCanvasTheme = theme => {
  canvasTheme = theme
  saveSettings()
}

export const toggleUiTheme = () =>
  setUiTheme(uiTheme === 'dark' ? 'light' : 'dark')

export const toggleCanvasTheme = () =>
  setCanvasTheme(canvasTheme === 'dark' ? 'light' : 'dark')
