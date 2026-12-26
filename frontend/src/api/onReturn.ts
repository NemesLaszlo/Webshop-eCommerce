/**
 * Tells once when somebody comes back to this page: from another tab, or from another window next to it. Returns how to stop.
 */
export function onReturn(tell: () => void): () => void {
  let isAway = false
  let toldAt = 0
  const comeBack = () => {
    // Coming from another tab makes both events, in an order that depends on the browser.
    if (document.visibilityState === 'hidden' || Date.now() - toldAt < 1_000) return
    toldAt = Date.now()
    tell()
  }
  const onFocus = () => {
    if (isAway) comeBack()
    isAway = false
  }
  // The window also loses the focus to a frame inside of it, such as the form of Stripe. Where it went is known a moment later.
  const onBlur = () => setTimeout(() => { isAway = !document.hasFocus() })
  document.addEventListener('visibilitychange', comeBack)
  window.addEventListener('focus', onFocus)
  window.addEventListener('blur', onBlur)
  return () => {
    document.removeEventListener('visibilitychange', comeBack)
    window.removeEventListener('focus', onFocus)
    window.removeEventListener('blur', onBlur)
  }
}
