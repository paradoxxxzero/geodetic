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
      attrs.push(`color = ${dotQuote(toHex(box.color))}`)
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
          value += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc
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

// A handful of the X11 colours graphviz likes to emit; anything else falls
// back to the default ink.
const NAMED_COLORS = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  aqua: '#00ffff',
  magenta: '#ff00ff',
  fuchsia: '#ff00ff',
  orange: '#ffa500',
  purple: '#800080',
  pink: '#ffc0cb',
  brown: '#a52a2a',
  gray: '#808080',
  grey: '#808080',
  lightblue: '#add8e6',
  lightgreen: '#90ee90',
  lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3',
  darkblue: '#00008b',
  darkgreen: '#006400',
  darkred: '#8b0000',
  darkgray: '#a9a9a9',
  darkgrey: '#a9a9a9',
  gold: '#ffd700',
  silver: '#c0c0c0',
  teal: '#008080',
  navy: '#000080',
  olive: '#808000',
  maroon: '#800000',
  lime: '#00ff00',
  indigo: '#4b0082',
  violet: '#ee82ee',
  coral: '#ff7f50',
  salmon: '#fa8072',
  khaki: '#f0e68c',
  lavender: '#e6e6fa',
  turquoise: '#40e0d0',
  orchid: '#da70d6',
  plum: '#dda0dd',
  tan: '#d2b48c',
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
  return null
}

const parsePos = value => {
  if (typeof value !== 'string') {
    return null
  }
  const [x, y] = value.split(',').map(part => Number(part.trim()))
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null
}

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

  const ensureNode = id => {
    if (!nodeIndex.has(id)) {
      nodeIndex.set(id, nodes.length)
      // Nodes first seen inside an edge statement still inherit the node
      // defaults declared so far.
      nodes.push({ id, attrs: { ...nodeDefaults } })
    }
    return nodeIndex.get(id)
  }

  const expectId = () => {
    const token = advance()
    if (!token || token.type !== 'id') {
      throw new Error('Expected a DOT identifier')
    }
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
        attrs: { ...edgeDefaults, ...attrs },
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
    return {
      text: String(node.attrs.label ?? node.id),
      center: xy(chart),
      color: parseColor(node.attrs.color) ?? [0.5, 0.5, 0.5],
      fontSize: 256,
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
        label: String(edge.attrs.label ?? ''),
      }
    })
    .filter(Boolean)
  return { boxes: boxesData, links: linksData }
}
