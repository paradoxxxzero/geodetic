// A tiny in-page prompt replacement. Resolves with the entered text, or null
// when cancelled. While it is open, keystrokes do not reach the app shortcuts.
export const askText = (title, value = '') =>
  new Promise(resolve => {
    const overlay = document.createElement('div')
    overlay.className = 'dialog-overlay'

    const panel = document.createElement('div')
    panel.className = 'dialog'

    const label = document.createElement('label')
    label.textContent = title

    const input = document.createElement('input')
    input.type = 'text'
    input.value = value

    const buttons = document.createElement('div')
    buttons.className = 'dialog-buttons'
    const cancel = document.createElement('button')
    cancel.type = 'button'
    cancel.textContent = 'Cancel'
    const ok = document.createElement('button')
    ok.type = 'button'
    ok.textContent = 'OK'

    const finish = result => {
      document.removeEventListener('keydown', onKey, true)
      overlay.remove()
      resolve(result)
    }
    const onKey = e => {
      e.stopPropagation()
      if (e.key === 'Escape') {
        e.preventDefault()
        finish(null)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        finish(input.value.trim() || null)
      }
    }

    cancel.addEventListener('click', () => finish(null))
    ok.addEventListener('click', () => finish(input.value.trim() || null))

    buttons.append(cancel, ok)
    panel.append(label, input, buttons)
    overlay.append(panel)
    document.body.append(overlay)

    document.addEventListener('keydown', onKey, true)
    input.focus()
    input.select()
  })
