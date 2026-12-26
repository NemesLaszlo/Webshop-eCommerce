import { useEffect, useRef, type RefObject } from 'react'

/** For when the element that had the focus is gone and nothing else is next to it. */
export const focusMain = () => document.getElementById('main')?.focus({ preventScroll: true })

/** The start of a list with pages. When another page is opened, it comes into view and takes the focus. */
export function useListStart<T extends HTMLElement>(page: number): RefObject<T | null> {
  const ref = useRef<T>(null)
  const shownPage = useRef(page)
  useEffect(() => {
    if (shownPage.current === page) return
    shownPage.current = page
    ref.current?.scrollIntoView({ block: 'start' })
    ref.current?.focus({ preventScroll: true })
  }, [page])
  return ref
}
