import { useEffect, useRef, useState, type CSSProperties } from 'react'

/** Under its button. Over it when there are less than 360 pixels below, and more above. */
function placeNextTo(button: HTMLElement): CSSProperties {
  const box = button.getBoundingClientRect()
  const { clientWidth, clientHeight } = document.documentElement
  const isBelow = clientHeight - box.bottom > Math.min(360, box.top)
  const isLeft = box.left + box.width / 2 < clientWidth / 2
  return {
    ...(isLeft ? { left: Math.max(8, box.left), right: 'auto' } : { right: Math.max(8, clientWidth - box.right), left: 'auto' }),
    ...(isBelow ? { top: box.bottom + 4, bottom: 'auto' } : { bottom: clientHeight - box.top + 4, top: 'auto' }),
    maxHeight: (isBelow ? clientHeight - box.bottom : box.top) - 12,
    minWidth: button.offsetWidth,
  }
}

/**
 * A panel that opens next to a button. `button` and `panel` are for the two elements, and `panelProps` goes on the panel. It is a
 * popover of the browser, which closes it on a click outside and puts it above everything, also above dialogs.
 */
export function usePopup(onShow: () => void) {
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  /** Its content is there. */
  const [open, setOpen] = useState(false)
  /** It can be seen, so something in it can scroll into view. */
  const [shown, setShown] = useState(false)
  const [style, setStyle] = useState<CSSProperties>({})
  const hide = () => panel.current?.hidePopover()

  // The panel does not move with its button.
  useEffect(() => {
    if (!open) return
    const place = () => button.current?.getBoundingClientRect().top
    const openedAt = place()
    const onScroll = () => {
      // The event of a scroll that ended just before the click arrives only now. The panel stands in the right place already.
      if (place() !== openedAt) hide()
    }
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', hide)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', hide)
    }
  }, [open])

  return {
    button, panel, open, shown, hide,
    show: () => panel.current?.showPopover(),
    panelProps: {
      popover: 'auto' as const, style,
      onBeforeToggle: (event: { newState: string }) => {
        if (event.newState !== 'open') return
        setStyle(placeNextTo(button.current!))
        // Safari does not focus a button that is clicked, and the keys have to arrive here.
        button.current!.focus({ preventScroll: true })
        setOpen(true)
        onShow()
      },
      onToggle: (event: { newState: string }) => {
        setOpen(event.newState === 'open')
        setShown(event.newState === 'open')
      },
    },
  }
}
