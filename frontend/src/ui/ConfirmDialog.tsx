import { useMutation } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { ApiError } from '../api/client.ts'
import { Button, ErrorNote } from './controls.tsx'
import { CloseButton, Dialog, DialogActions } from './Dialog.tsx'
import type { ButtonLook } from './styles.ts'

/** Asks before something happens, and stays open with the reason when it did not work. */
export function ConfirmDialog({ title, action, look = 'primary', keep, onConfirm, onClose, children }: {
  title: string
  /** The words on the button that does it. */
  action: string
  look?: ButtonLook
  /** The words on the other button, where "Cancel" could be read as the action. */
  keep?: string
  /** Also closes the dialog, or the place where it stands, when it is done. */
  onConfirm: () => Promise<unknown>
  onClose: () => void
  children: ReactNode
}) {
  const { mutate, isPending, error } = useMutation({ mutationFn: onConfirm })
  return (
    <Dialog title={title} isBusy={isPending} onClose={onClose}>
      <div className="space-y-3 text-sm [overflow-wrap:anywhere]">
        {children}
        {error && <ErrorNote>{error instanceof ApiError ? error.message : 'Something went wrong. Please try again.'}</ErrorNote>}
      </div>
      <DialogActions>
        <CloseButton>{keep}</CloseButton>
        <Button look={look} isBusy={isPending} onClick={() => mutate()}>{action}</Button>
      </DialogActions>
    </Dialog>
  )
}
