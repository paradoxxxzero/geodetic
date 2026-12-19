// Colour helpers. The app's palette mixes hex numbers (0xffffff), hex strings
// ('#000000') and linear float arrays (box.color). The renderer passes colours
// through as sRGB bytes, so hex values are used directly; box.color was fed to
// Three.js as a linear value that the renderer encoded on output (reading
// brighter than the sRGB value), so it is converted once here to keep the look.

export const linearToSrgb = channel =>
  channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055

// sRGB 0..1 -> linear 0..1. Lighting is physically a linear-space operation, so
// palette colours are decoded here before the surface shader multiplies them by
// the headlight term (the former Three.js ShaderMaterial received linear values
// from Color and shaded in linear space).
export const srgbToLinear = channel =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4

export const srgbToLinearRgb = ([r, g, b]) => [
  srgbToLinear(r),
  srgbToLinear(g),
  srgbToLinear(b),
]

// Hex number (0xrrggbb) or string ('#rrggbb' / 'rrggbb') -> [r, g, b] in 0..1.
export const hexToRgb = color => {
  let r
  let g
  let b
  if (typeof color === 'number') {
    r = (color >> 16) & 255
    g = (color >> 8) & 255
    b = color & 255
  } else {
    const hex = color.replace('#', '')
    r = parseInt(hex.slice(0, 2), 16)
    g = parseInt(hex.slice(2, 4), 16)
    b = parseInt(hex.slice(4, 6), 16)
  }
  return [r / 255, g / 255, b / 255]
}

// Hex number (0xrrggbb) -> '#rrggbb' string; palette values are sRGB.
export const hexCss = color => `#${color.toString(16).padStart(6, '0')}`

// Linear 0..1 float array -> '#rrggbb' (used to bake box face colours).
export const rgbToHex = (color = [0, 0, 0]) =>
  '#' +
  color
    .map(channel =>
      Math.round(Math.min(1, Math.max(0, channel)) * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')
