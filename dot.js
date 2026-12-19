// Graphviz DOT import/export.
//
// A diagram maps onto a DOT graph naturally: every box is a node (its text is
// the label, its colour the node colour, its chart position the `pos`
// attribute) and every link is an edge (directed links use `->`, undirected
// ones `--`, or `-> [dir=none]` inside a digraph). The parser is a small
// hand-rolled tokenizer + recursive-descent reader covering the constructs
// real DOT files use: strict/digraph/graph headers, subgraphs, node and edge
// statements (including chains), attribute lists, default attributes and the
// three comment styles.
import { boxes, links } from './objects'
import { chartOf, xy } from './math'
import { DOT_SHAPE_FROM } from './shapes'
import { DEFAULT_FONT, FONTS } from './fonts'

const dotQuote = value =>
  '"' +
  String(value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n') +
  '"'

// [r,g,b] in 0..1 -> "#rrggbb"
const toHex = (color = [0.5, 0.5, 0.5]) =>
  '#' +
  color
    .map(channel =>
      Math.round(Math.min(1, Math.max(0, channel)) * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')

const fmt = value => String(Math.round(value * 1e4) / 1e4)

// Our arrowhead styles <-> Graphviz arrowhead/arrowtail names. Graphviz has a
// native diamond head, so every style has a faithful counterpart; the reverse
// map folds Graphviz's open variants (inv/odot/obox/odiamond) onto the closest
// style we draw.
const DOT_HEAD = {
  none: 'none',
  arrow: 'normal',
  open: 'vee',
  diamond: 'diamond',
  dot: 'dot',
  box: 'box',
}
const DOT_FROM = {
  none: 'none',
  normal: 'arrow',
  inv: 'open',
  vee: 'open',
  diamond: 'diamond',
  odiamond: 'diamond',
  dot: 'dot',
  odot: 'dot',
  box: 'box',
  obox: 'box',
}
const linkEnds = link => ({
  head: link.head ?? 'none',
  tail: link.tail ?? 'none',
})
const linkDirected = link => {
  const { head, tail } = linkEnds(link)
  return head !== 'none' || tail !== 'none'
}

// Serialise the current diagram. Positions travel in the `pos` attribute as
// chart coordinates, so exporting and re-importing at the same curvature
// lands every box back where it was (chartOf/xy are inverses).
export const toDot = () => {
  const directed = links.some(linkDirected)
  // Node ids are the box texts, made unique with a numeric suffix when two
  // boxes share a label; the label attribute then keeps the exact text.
  const used = new Set()
  const ids = boxes.map(box => {
    const base = String(box.text ?? '').trim() || 'node'
    let id = base
    let suffix = 2
    while (used.has(id)) {
      id = `${base} ${suffix}`
      suffix += 1
    }
    used.add(id)
    return id
  })

  const lines = [directed ? 'digraph geodetic {' : 'graph geodetic {']
  lines.push('  node [shape = box, fontname = "Helvetica, Arial, sans-serif"];')
  lines.push('  edge [fontname = "Helvetica, Arial, sans-serif"];')
  if (boxes.length) {
    lines.push('')
    boxes.forEach((box, i) => {
      const attrs = []
      if (ids[i] !== box.text) {
        attrs.push(`label = ${dotQuote(box.text ?? '')}`)
      }
      // The default node shape is a box; only non-rectangular shapes travel.
      if (box.shape && box.shape !== 'box') {
        attrs.push(`shape = ${box.shape}`)
      }
      // Only a non-default size travels; Graphviz measures it in points, so
      // convert back from our px raster size (256 px <-> 14 pt).
      if (box.fontSize && box.fontSize !== 256) {
        attrs.push(`fontsize = ${fmt((box.fontSize * 14) / 256)}`)
      }
      // The label family travels as fontname; the default is omitted (the graph
      // level default covers it).
      if (box.font && box.font !== DEFAULT_FONT) {
        attrs.push(`fontname = ${dotQuote(box.font)}`)
      }
      // The label colour travels as fontcolor; the theme default is omitted.
      if (box.textColor?.some(channel => channel !== 0)) {
        attrs.push(`fontcolor = ${dotQuote(toHex(box.textColor))}`)
      }
      // A node without a colour of its own follows the canvas theme, so the
      // attribute is omitted and re-imports stay theme-coloured.
      if (box.color) {
        attrs.push(`color = ${dotQuote(toHex(box.color))}`)
      }
      const [x, y] = chartOf(box.center)
      attrs.push(`pos = ${dotQuote(`${fmt(x)},${fmt(y)}`)}`)
      lines.push(`  ${dotQuote(ids[i])} [${attrs.join(', ')}];`)
    })
  }
  if (links.length) {
    lines.push('')
    links.forEach(link => {
      const from = boxes.indexOf(link.boxes[0])
      const to = boxes.indexOf(link.boxes[1])
      if (from < 0 || to < 0) {
        return
      }
      const attrs = []
      if (link.label) {
        attrs.push(`label = ${dotQuote(link.label)}`)
      }
      if (link.color) {
        attrs.push(`color = ${dotQuote(toHex(link.color))}`)
      }
      const { head, tail } = linkEnds(link)
      if (directed) {
        // A digraph needs `->` for every edge. `dir` says which ends carry an
        // arrow (forward = head only, back = tail only, both, none); the
        // shapes travel as arrowhead/arrowtail. This keeps a tail-only link
        // from being read back as head-only.
        if (head !== 'none' && tail !== 'none') {
          attrs.push('dir = both')
          attrs.push(`arrowhead = ${DOT_HEAD[head]}`)
          attrs.push(`arrowtail = ${DOT_HEAD[tail]}`)
        } else if (head !== 'none') {
          attrs.push(`arrowhead = ${DOT_HEAD[head]}`)
        } else if (tail !== 'none') {
          attrs.push('dir = back')
          attrs.push(`arrowtail = ${DOT_HEAD[tail]}`)
        } else {
          attrs.push('dir = none')
        }
      }
      const op = directed ? '->' : '--'
      const suffix = attrs.length ? ` [${attrs.join(', ')}]` : ''
      lines.push(
        `  ${dotQuote(ids[from])} ${op} ${dotQuote(ids[to])}${suffix};`
      )
    })
  }
  lines.push('}')
  return `${lines.join('\n')}\n`
}

// --- Parsing ---------------------------------------------------------------

const isAlpha = ch => /[A-Za-z_]/.test(ch)
const isAlphaNum = ch => /[A-Za-z0-9_]/.test(ch)
const isDigit = ch => /[0-9]/.test(ch)

const tokenize = text => {
  const tokens = []
  let i = 0
  const n = text.length
  while (i < n) {
    const ch = text[i]
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') {
        i += 1
      }
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      i += 2
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) {
        i += 1
      }
      i += 2
      continue
    }
    if (ch === '#') {
      while (i < n && text[i] !== '\n') {
        i += 1
      }
      continue
    }
    if (ch === '-' && text[i + 1] === '>') {
      tokens.push({ type: '->' })
      i += 2
      continue
    }
    if (ch === '-' && text[i + 1] === '-') {
      tokens.push({ type: '--' })
      i += 2
      continue
    }
    if (ch === '"') {
      i += 1
      let value = ''
      while (i < n && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < n) {
          const esc = text[i + 1]
          // \n is a newline; \l and \r are Graphviz line-alignment escapes that
          // also start a new line (our labels are single-line for now, but this
          // at least keeps the text from being corrupted into a stray l/r).
          value +=
            esc === 'n' || esc === 'l' || esc === 'r'
              ? '\n'
              : esc === 't'
                ? '\t'
                : esc
          i += 2
        } else {
          value += text[i]
          i += 1
        }
      }
      i += 1
      tokens.push({ type: 'id', value, quoted: true })
      continue
    }
    if (ch === '<') {
      // HTML-like string: kept verbatim, it cannot map onto box text anyway.
      i += 1
      let value = '<'
      let depth = 1
      while (i < n && depth > 0) {
        if (text[i] === '<') {
          depth += 1
        } else if (text[i] === '>') {
          depth -= 1
        }
        value += text[i]
        i += 1
      }
      tokens.push({ type: 'id', value, quoted: true })
      continue
    }
    if (
      isAlpha(ch) ||
      isDigit(ch) ||
      (ch === '-' && (isDigit(text[i + 1]) || text[i + 1] === '.'))
    ) {
      let value = ''
      if (ch === '-') {
        value += ch
        i += 1
      }
      while (i < n && (isAlphaNum(text[i]) || text[i] === '.')) {
        value += text[i]
        i += 1
      }
      tokens.push({ type: 'id', value, quoted: false })
      continue
    }
    if ('{}[];=,:'.includes(ch)) {
      tokens.push({ type: ch })
      i += 1
      continue
    }
    i += 1
  }
  return tokens
}

// The CSS/X11 named colours graphviz accepts, plus the grey spellings it
// likes to emit. Anything unrecognised falls back to the default ink.
const NAMED_COLORS = {
  aliceblue: '#f0f8ff',
  antiquewhite: '#faebd7',
  aqua: '#00ffff',
  aquamarine: '#7fffd4',
  azure: '#f0ffff',
  beige: '#f5f5dc',
  bisque: '#ffe4c4',
  black: '#000000',
  blanchedalmond: '#ffebcd',
  blue: '#0000ff',
  blueviolet: '#8a2be2',
  brown: '#a52a2a',
  burlywood: '#deb887',
  cadetblue: '#5f9ea0',
  chartreuse: '#7fff00',
  chocolate: '#d2691e',
  coral: '#ff7f50',
  cornflowerblue: '#6495ed',
  cornsilk: '#fff8dc',
  crimson: '#dc143c',
  cyan: '#00ffff',
  darkblue: '#00008b',
  darkcyan: '#008b8b',
  darkgoldenrod: '#b8860b',
  darkgray: '#a9a9a9',
  darkgrey: '#a9a9a9',
  darkgreen: '#006400',
  darkkhaki: '#bdb76b',
  darkmagenta: '#8b008b',
  darkolivegreen: '#556b2f',
  darkorange: '#ff8c00',
  darkorchid: '#9932cc',
  darkred: '#8b0000',
  darksalmon: '#e9967a',
  darkseagreen: '#8fbc8f',
  darkslateblue: '#483d8b',
  darkslategray: '#2f4f4f',
  darkslategrey: '#2f4f4f',
  darkturquoise: '#00ced1',
  darkviolet: '#9400d3',
  deeppink: '#ff1493',
  deepskyblue: '#00bfff',
  dimgray: '#696969',
  dimgrey: '#696969',
  dodgerblue: '#1e90ff',
  firebrick: '#b22222',
  floralwhite: '#fffaf0',
  forestgreen: '#228b22',
  fuchsia: '#ff00ff',
  gainsboro: '#dcdcdc',
  ghostwhite: '#f8f8ff',
  gold: '#ffd700',
  goldenrod: '#daa520',
  gray: '#808080',
  grey: '#808080',
  green: '#008000',
  greenyellow: '#adff2f',
  honeydew: '#f0fff0',
  hotpink: '#ff69b4',
  indianred: '#cd5c5c',
  indigo: '#4b0082',
  ivory: '#fffff0',
  khaki: '#f0e68c',
  lavender: '#e6e6fa',
  lavenderblush: '#fff0f5',
  lawngreen: '#7cfc00',
  lemonchiffon: '#fffacd',
  lightblue: '#add8e6',
  lightcoral: '#f08080',
  lightcyan: '#e0ffff',
  lightgoldenrodyellow: '#fafad2',
  lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3',
  lightgreen: '#90ee90',
  lightpink: '#ffb6c1',
  lightsalmon: '#ffa07a',
  lightseagreen: '#20b2aa',
  lightskyblue: '#87cefa',
  lightslategray: '#778899',
  lightslategrey: '#778899',
  lightsteelblue: '#b0c4de',
  lightyellow: '#ffffe0',
  lime: '#00ff00',
  limegreen: '#32cd32',
  linen: '#faf0e6',
  magenta: '#ff00ff',
  maroon: '#800000',
  mediumaquamarine: '#66cdaa',
  mediumblue: '#0000cd',
  mediumorchid: '#ba55d3',
  mediumpurple: '#9370db',
  mediumseagreen: '#3cb371',
  mediumslateblue: '#7b68ee',
  mediumspringgreen: '#00fa9a',
  mediumturquoise: '#48d1cc',
  mediumvioletred: '#c71585',
  midnightblue: '#191970',
  mintcream: '#f5fffa',
  mistyrose: '#ffe4e1',
  moccasin: '#ffe4b5',
  navajowhite: '#ffdead',
  navy: '#000080',
  oldlace: '#fdf5e6',
  olive: '#808000',
  olivedrab: '#6b8e23',
  orange: '#ffa500',
  orangered: '#ff4500',
  orchid: '#da70d6',
  palegoldenrod: '#eee8aa',
  palegreen: '#98fb98',
  paleturquoise: '#afeeee',
  palevioletred: '#db7093',
  papayawhip: '#ffefd5',
  peachpuff: '#ffdab9',
  peru: '#cd853f',
  pink: '#ffc0cb',
  plum: '#dda0dd',
  powderblue: '#b0e0e6',
  purple: '#800080',
  rebeccapurple: '#663399',
  red: '#ff0000',
  rosybrown: '#bc8f8f',
  royalblue: '#4169e1',
  saddlebrown: '#8b4513',
  salmon: '#fa8072',
  sandybrown: '#f4a460',
  seagreen: '#2e8b57',
  seashell: '#fff5ee',
  sienna: '#a0522d',
  silver: '#c0c0c0',
  skyblue: '#87ceeb',
  slateblue: '#6a5acd',
  slategray: '#708090',
  slategrey: '#708090',
  snow: '#fffafa',
  springgreen: '#00ff7f',
  steelblue: '#4682b4',
  tan: '#d2b48c',
  teal: '#008080',
  thistle: '#d8bfd8',
  tomato: '#ff6347',
  turquoise: '#40e0d0',
  violet: '#ee82ee',
  wheat: '#f5deb3',
  white: '#ffffff',
  whitesmoke: '#f5f5f5',
  yellow: '#ffff00',
  yellowgreen: '#9acd32',
}

// Graphviz also accepts HSV triples ("h s v", each in 0..1).
const hsvToRgb = (h, s, v) => {
  const i = Math.floor(h * 6)
  const f = h * 6 - i
  const p = v * (1 - s)
  const q = v * (1 - f * s)
  const t = v * (1 - (1 - f) * s)
  const rgb = [
    [v, t, p],
    [q, v, p],
    [p, v, t],
    [p, q, v],
    [t, p, v],
    [v, p, q],
  ][i % 6]
  return rgb
}

const parseColor = value => {
  if (typeof value !== 'string') {
    return null
  }
  const v = value.trim().toLowerCase()
  if (v.startsWith('#')) {
    const hex = v.slice(1)
    if (/^[0-9a-f]{3}$/.test(hex)) {
      return [0, 1, 2].map(i => parseInt(hex[i] + hex[i], 16) / 255)
    }
    if (/^[0-9a-f]{6}$/.test(hex)) {
      return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    }
    return null
  }
  if (NAMED_COLORS[v]) {
    return parseColor(NAMED_COLORS[v])
  }
  const hsv = v.split(/\s+/).map(Number)
  if (hsv.length === 3 && hsv.every(Number.isFinite)) {
    const [h, s, val] = hsv.map(x => Math.min(1, Math.max(0, x)))
    return hsvToRgb(h, s, val)
  }
  return null
}

const parsePos = value => {
  if (typeof value !== 'string') {
    return null
  }
  const [x, y] = value.split(',').map(part => Number(part.trim()))
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null
}

// Graphviz font sizes are in points (default 14); our fontSize is the texture
// rasterisation size in px (default 256). Anchor the Graphviz default to ours
// and scale linearly, clamped to the range the editor allows (32..1024).
const parseFontSize = value => {
  const pt = typeof value === 'string' ? parseFloat(value) : Number(value)
  if (!Number.isFinite(pt) || pt <= 0) {
    return 256
  }
  return Math.max(32, Math.min(1024, Math.round((pt * 256) / 14)))
}

// Graphviz `fontname` is a free-form font spec (a family, a comma-separated
// fallback list, or a full name like "Times-Bold"). Map it onto one of the
// bundled families when it is recognisable; anything else (or nothing) yields
// null so the box falls back to the default font.
const parseFontname = value => {
  if (!value) {
    return null
  }
  const lower = String(value).toLowerCase()
  const match = FONTS.find(font => lower.includes(font.value.toLowerCase()))
  return match ? match.value : null
}

// HTML-like labels (<b>…</b>, <table>…) cannot map onto a box's single line of
// text; reduce them to their text (decoding the basic entities) so the label
// stays readable instead of showing raw markup.
const stripHtml = value => {
  const text = String(value)
  if (!text.includes('<')) {
    return text
  }
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim()
}

// The visible text of a node/edge label.
const labelText = value =>
  value === undefined || value === null ? '' : stripHtml(value)

// Nodes without a pos land on a centred grid in chart units.
const gridPosition = (index, count) => {
  const cols = Math.max(1, Math.ceil(Math.sqrt(count)))
  const rows = Math.max(1, Math.ceil(count / cols))
  const spacing = 2
  const col = index % cols
  const row = Math.floor(index / cols)
  return [(col - (cols - 1) / 2) * spacing, (row - (rows - 1) / 2) * spacing]
}

const parseDot = text => {
  const tokens = tokenize(text)
  let pos = 0
  const peek = () => tokens[pos]
  const advance = () => tokens[pos++]
  const at = type => peek() && peek().type === type
  const atValue = value =>
    peek() && peek().type === 'id' && peek().value === value

  const nodes = []
  const nodeIndex = new Map()
  const edges = []
  let nodeDefaults = {}
  let edgeDefaults = {}
  let graphDefaults = {}

  // `graph [ … ]` sets graph-level attributes; most of them (a title, a
  // background) have no node/edge meaning, so they are kept out of the
  // fallback that graph defaults provide to nodes and edges.
  const GRAPH_ONLY = new Set(['label', 'bgcolor', 'URL', 'tooltip', 'ID'])
  const inheritable = attrs =>
    Object.fromEntries(
      Object.entries(attrs).filter(([k]) => !GRAPH_ONLY.has(k))
    )

  // Node ids may carry :port or :compass-point suffixes (a:n, a:port, a:p:ne).
  // A colon only ever introduces a port, so strip it wherever a node id is
  // read; otherwise the ':' would break edge parsing (a:n -> b:s is a -> b).
  const stripPort = () => {
    while (at(':')) {
      advance()
      if (peek() && peek().type === 'id') {
        advance()
      }
    }
  }

  const ensureNode = id => {
    if (!nodeIndex.has(id)) {
      nodeIndex.set(id, nodes.length)
      // Nodes first seen inside an edge statement still inherit the graph and
      // node defaults declared so far.
      nodes.push({
        id,
        attrs: { ...inheritable(graphDefaults), ...nodeDefaults },
      })
    }
    return nodeIndex.get(id)
  }

  const expectId = () => {
    const token = advance()
    if (!token || token.type !== 'id') {
      throw new Error('Expected a DOT identifier')
    }
    stripPort()
    return token.value
  }

  const parseAttrList = () => {
    advance() // '['
    const attrs = {}
    while (peek() && peek().type !== ']') {
      if (peek().type === ';' || peek().type === ',') {
        advance()
        continue
      }
      if (peek().type === 'id') {
        const key = advance().value
        if (at('=')) {
          advance()
          attrs[key] = peek() && peek().type === 'id' ? advance().value : true
        } else {
          attrs[key] = true
        }
      } else {
        advance()
      }
    }
    if (at(']')) {
      advance()
    }
    return attrs
  }

  const parseStmtList = () => {
    while (peek() && peek().type !== '}') {
      if (peek().type === ';') {
        advance()
        continue
      }
      parseStmt()
    }
  }

  const parseEdgeStmt = firstId => {
    ensureNode(firstId)
    let source = firstId
    while (at('->') || at('--')) {
      const op = advance().type
      const target = expectId()
      ensureNode(target)
      const attrs = at('[') ? parseAttrList() : {}
      edges.push({
        source,
        target,
        op,
        attrs: { ...inheritable(graphDefaults), ...edgeDefaults, ...attrs },
      })
      source = target
    }
    if (at(';')) {
      advance()
    }
  }

  const parseStmt = () => {
    if (at('[')) {
      const attrs = parseAttrList()
      nodeDefaults = { ...nodeDefaults, ...attrs }
      return
    }
    if (
      (atValue('node') || atValue('edge') || atValue('graph')) &&
      tokens[pos + 1] &&
      tokens[pos + 1].type === '['
    ) {
      const scope = advance().value
      const attrs = parseAttrList()
      if (scope === 'node') {
        nodeDefaults = { ...nodeDefaults, ...attrs }
      } else if (scope === 'edge') {
        edgeDefaults = { ...edgeDefaults, ...attrs }
      } else if (scope === 'graph') {
        graphDefaults = { ...graphDefaults, ...attrs }
      }
      return
    }
    if (atValue('subgraph')) {
      advance()
      if (peek() && peek().type === 'id') {
        advance()
      }
      if (at('{')) {
        advance()
        parseStmtList()
        if (at('}')) {
          advance()
        }
      }
      return
    }
    if (at('{')) {
      advance()
      parseStmtList()
      if (at('}')) {
        advance()
      }
      return
    }
    if (peek() && peek().type === 'id') {
      const firstId = advance().value
      stripPort()
      if (at('->') || at('--')) {
        parseEdgeStmt(firstId)
        return
      }
      const attrs = at('[') ? parseAttrList() : {}
      const index = ensureNode(firstId)
      nodes[index].attrs = { ...nodes[index].attrs, ...attrs }
      if (at(';')) {
        advance()
      }
      return
    }
    advance()
  }

  if (atValue('strict')) {
    advance()
  }
  if (atValue('digraph') || atValue('graph')) {
    advance()
    if (peek() && peek().type === 'id') {
      advance()
    }
  }
  if (at('{')) {
    advance()
    parseStmtList()
    if (at('}')) {
      advance()
    }
  }
  if (pos < tokens.length) {
    throw new Error('Unexpected trailing DOT content')
  }

  return { nodes, edges }
}

// Parse DOT text into snapshot-shaped boxes/links. Positions come from the
// `pos` attribute when present (mapped through xy at the current curvature),
// otherwise from a grid. The caller merges this with the live settings.
export const fromDot = text => {
  const { nodes, edges } = parseDot(text)
  if (!nodes.length) {
    throw new Error('No nodes in DOT file')
  }
  const indexById = new Map()
  const boxesData = nodes.map((node, i) => {
    indexById.set(node.id, i)
    const chart = parsePos(node.attrs.pos) ?? gridPosition(i, nodes.length)
    // Graphviz separates the border (color) from the fill (fillcolor, only
    // meaningful with style=filled). A box has a single face colour, so use the
    // fill when the node is filled and fall back to the border colour.
    const filled = /filled/.test(String(node.attrs.style ?? ''))
    const fill = filled ? parseColor(node.attrs.fillcolor) : null
    return {
      text: labelText(node.attrs.label ?? node.id),
      center: xy(chart),
      color: fill ?? parseColor(node.attrs.color) ?? null,
      // fontcolor tints the label; the default (absent) follows the theme.
      textColor: parseColor(node.attrs.fontcolor) ?? null,
      fontSize: parseFontSize(node.attrs.fontsize),
      // fontname picks the label family; unrecognised specs fall back to the
      // default (createBox normalises a null).
      font: parseFontname(node.attrs.fontname),
      // Graphviz shape names map onto the supported set; unknown shapes
      // (records, composites, …) fall back to a plain box.
      shape: DOT_SHAPE_FROM[node.attrs.shape] ?? 'box',
    }
  })
  const linksData = edges
    .map(edge => {
      const from = indexById.get(edge.source)
      const to = indexById.get(edge.target)
      if (from === undefined || to === undefined) {
        return null
      }
      // `dir` decides which ends carry an arrow: forward (the digraph
      // default) = head only, back = tail only, both = each end, none =
      // neither. Shapes come from arrowhead/arrowtail, defaulting to a plain
      // arrow. Undirected edges never carry arrowheads.
      const dir = edge.attrs.dir ?? (edge.op === '->' ? 'forward' : 'none')
      let head = 'none'
      let tail = 'none'
      if (dir === 'forward') {
        head = DOT_FROM[edge.attrs.arrowhead] ?? 'arrow'
      } else if (dir === 'back') {
        tail = DOT_FROM[edge.attrs.arrowtail] ?? 'arrow'
      } else if (dir === 'both') {
        head = DOT_FROM[edge.attrs.arrowhead] ?? 'arrow'
        tail = DOT_FROM[edge.attrs.arrowtail] ?? head
      }
      return {
        boxIndices: [from, to],
        color: parseColor(edge.attrs.color) ?? null,
        head,
        tail,
        label: labelText(edge.attrs.label ?? ''),
      }
    })
    .filter(Boolean)
  return { boxes: boxesData, links: linksData }
}
