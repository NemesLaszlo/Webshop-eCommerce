import { useMutation } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { ApiError } from '../api/client.ts'
import { Button, ErrorNote } from '../ui/controls.tsx'
import { Dialog, DialogActions } from '../ui/Dialog.tsx'
import type { ButtonLook } from '../ui/styles.ts'

/** Asks before something happens, and stays open with the reason when it did not work. */
export function ConfirmDialog({ title, action, look = 'primary', onConfirm, onClose, children }: {
  title: string
  /** The words on the button that does it. */
  action: string
  look?: ButtonLook
  /** Also closes the dialog, or the place where it stands, when it is done. */
  onConfirm: () => Promise<unknown>
  onClose: () => void
  children: ReactNode
}) {
  const { mutate, isPending, error } = useMutation({ mutationFn: onConfirm })
  // Closed in the middle, nobody would see whether it worked.
  const close = () => { if (!isPending) onClose() }
  return (
    <Dialog title={title} onClose={close}>
      <div className="space-y-3 text-sm [overflow-wrap:anywhere]">
        {children}
        {error && <ErrorNote>{error instanceof ApiError ? error.message : 'Something went wrong. Please try again.'}</ErrorNote>}
      </div>
      <DialogActions>
        <Button onClick={close}>Cancel</Button>
        <Button look={look} isBusy={isPending} onClick={() => mutate()}>{action}</Button>
      </DialogActions>
    </Dialog>
  )
}
