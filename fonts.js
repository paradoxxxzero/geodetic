// Box-label fonts, self-hosted from Google Fonts via @fontsource (latin subset,
// weight 400 — the only weight the rasteriser uses). They are bundled, so the
// app works offline and the files load from local assets rather than a CDN.
//
// Canvas `ctx.font` only picks a web font up once it is actually loaded, and
// makeTextTexture() is synchronous, so the fonts are loaded up front (see
// loadAllFonts in main.js) instead of being fetched lazily per label.
import '@fontsource/inter/latin-400.css'
import '@fontsource/roboto/latin-400.css'
import '@fontsource/montserrat/latin-400.css'
import '@fontsource/merriweather/latin-400.css'
import '@fontsource/fira-code/latin-400.css'
import '@fontsource/caveat/latin-400.css'
import '@fontsource/architects-daughter/latin-400.css'
import '@fontsource/orbitron/latin-400.css'
import '@fontsource/audiowide/latin-400.css'

export const FONTS = [
  { value: 'Inter', label: 'Inter' },
  { value: 'Roboto', label: 'Roboto' },
  { value: 'Montserrat', label: 'Montserrat' },
  { value: 'Merriweather', label: 'Merriweather' },
  { value: 'Fira Code', label: 'Fira Code' },
  { value: 'Caveat', label: 'Caveat' },
  { value: 'Architects Daughter', label: 'Architects Daughter' },
  { value: 'Orbitron', label: 'Orbitron' },
  { value: 'Audiowide', label: 'Audiowide' },
]

export const DEFAULT_FONT = 'Inter'

const loaded = new Set()

// Force-load one family through the CSS Font Loading API. Resolves even if the
// font is unavailable (the rasteriser then falls back), so a missing file never
// blocks the diagram.
export const loadFont = async family => {
  if (loaded.has(family)) {
    return
  }
  try {
    await document.fonts.load(`400 16px "${family}"`)
    loaded.add(family)
  } catch {
    // Leave it out of `loaded`; rasterisation falls back to sans-serif.
  }
}

export const loadAllFonts = () =>
  Promise.all(FONTS.map(font => loadFont(font.value)))
