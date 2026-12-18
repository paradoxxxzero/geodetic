import { snapshot, restore } from './state'

const DIAGRAM_KEY = 'geodetic.diagram'
const LIMIT = 100

let past = []
let future = []
let saveTimer = null

export const saveNow = () => {
  try {
    localStorage.setItem(DIAGRAM_KEY, JSON.stringify(snapshot()))
  } catch {
    // Private browsing / disabled storage: edits still work in memory.
  }
}

const scheduleSave = () => {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveNow, 400)
}

export const record = () => {
  past.push(JSON.stringify(snapshot()))
  if (past.length > LIMIT) {
    past.shift()
  }
  future = []
  scheduleSave()
}

export const undo = () => {
  if (!past.length) {
    return false
  }
  future.push(JSON.stringify(snapshot()))
  restore(JSON.parse(past.pop()))
  saveNow()
  return true
}

export const redo = () => {
  if (!future.length) {
    return false
  }
  past.push(JSON.stringify(snapshot()))
  restore(JSON.parse(future.pop()))
  saveNow()
  return true
}

export const canUndo = () => past.length > 0
export const canRedo = () => future.length > 0

export const loadSaved = () => {
  try {
    const raw = localStorage.getItem(DIAGRAM_KEY)
    if (!raw) {
      return false
    }
    restore(JSON.parse(raw))
    return true
  } catch {
    return false
  }
}

export const clearHistory = () => {
  past = []
  future = []
}
