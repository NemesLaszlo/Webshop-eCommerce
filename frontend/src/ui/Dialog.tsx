import { X } from 'lucide-react'
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { IconButton } from './controls.tsx'

/** The browser's own dialog: it keeps the focus inside, closes with Escape and gives the focus back. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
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
        onClose()
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto overscroll-contain rounded-lg bg-surface text-ink outline-none backdrop:bg-black/50"
    >
      <div className="flex items-start gap-3 px-5 pt-4">
        <h2 id={titleId} className="min-w-0 flex-1 py-1.5 text-lg font-semibold">{title}</h2>
        <IconButton icon={X} label="Close" onClick={onClose} />
      </div>
      <div className="px-5 pt-3 pb-5">{children}</div>
    </dialog>
  )
}

export const DialogActions = ({ children }: { children: ReactNode }) => <div className="mt-6 flex flex-wrap justify-end gap-2">{children}</div>
