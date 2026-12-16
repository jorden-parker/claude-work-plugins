const OUTCOME_SHOWN_MS = 1600
const OUTCOME_LABELS = { copied: 'Copied', failed: 'Not copied' }
const copyStatus = document.getElementById('copy-status')
const restoreTimers = new WeakMap()

const showOutcome = (button, outcome) => {
  const spokenLabel = button.getAttribute('aria-label')
  const restingLabel = button.dataset.restingLabel ?? button.textContent

  button.dataset.restingLabel = restingLabel
  button.style.minWidth = `${button.getBoundingClientRect().width}px`
  button.dataset.state = outcome
  button.textContent = OUTCOME_LABELS[outcome]
  copyStatus.textContent =
    outcome === 'copied' ? spokenLabel.replace(/^Copy/, 'Copied') : `${spokenLabel} did not work`
  clearTimeout(restoreTimers.get(button))
  restoreTimers.set(
    button,
    setTimeout(() => {
      delete button.dataset.state
      button.textContent = restingLabel
    }, OUTCOME_SHOWN_MS),
  )
}

document.addEventListener('click', async event => {
  const button = event.target.closest('button[data-copy]')

  if (button === null) {
    return
  }

  try {
    await navigator.clipboard.writeText(button.dataset.copy)
    showOutcome(button, 'copied')
  } catch {
    showOutcome(button, 'failed')
  }
})
