import { useCallback, useEffect, useRef } from 'react'
import { useLocation } from 'react-router'

/**
 * Returns a function that waits until the next page, or the error in its place, is shown instead of this one. For changes that this
 * page must not see: `navigate()` is over before that. React draws a page whose code had to be loaded in its own time, and the router
 * does not use `flushSync` for it. So this waits for the moment when React takes the old page away.
 */
export function usePageGone(): () => Promise<void> {
  // The same page at a new address counts too: somebody clicked its link while the next page was loading.
  const { key } = useLocation()
  const isHere = useRef(false)
  const waiting = useRef<(() => void)[]>([])
  useEffect(() => {
    isHere.current = true
    return () => {
      isHere.current = false
      const goOn = waiting.current
      waiting.current = []
      for (const resolve of goOn) resolve()
    }
  }, [key])
  return useCallback(() => new Promise((resolve) => {
    if (isHere.current) waiting.current.push(resolve)
    else resolve()
  }), [])
}
