import { X } from 'lucide-react'
import { createContext, use, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Button, IconButton } from './controls.tsx'
import { HEADING } from './styles.ts'

const Close = createContext(() => {})

/** The browser's own dialog: it keeps the focus inside, closes with Escape and gives the focus back. */
export function Dialog({ title, isBusy = false, onClose, children }: {
  title: string
  /** While a request runs, nothing closes it: nobody would see whether it worked. */
  isBusy?: boolean
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const close = () => { if (!isBusy) onClose() }
  // A layout effect, because the browser gives the focus back only while the dialog is still in the page.
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    // Not the first field, as the browser would do: on a phone that opens the keyboard over the content.
    dialog.focus()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref} tabIndex={-1} aria-labelledby={titleId}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        close()
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto overscroll-contain rounded-lg bg-surface text-ink outline-none backdrop:bg-black/50"
    >
      <div className="flex items-start gap-3 px-5 pt-4">
        <h2 id={titleId} className={`${HEADING} min-w-0 flex-1 py-1.5`}>{title}</h2>
        <IconButton icon={X} label="Close" onClick={close} />
      </div>
      <div className="px-5 pt-3 pb-5"><Close value={close}>{children}</Close></div>
    </dialog>
  )
}

/** The buttons at the end of a dialog. */
export const DialogActions = ({ children }: { children: ReactNode }) => <div className="mt-6 flex flex-wrap justify-end gap-2">{children}</div>

/** The button that closes the dialog around it without doing anything. */
export const CloseButton = ({ children = 'Cancel' }: { children?: ReactNode }) => <Button onClick={use(Close)}>{children}</Button>
