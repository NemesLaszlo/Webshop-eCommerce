import { useEffect, type RefObject } from 'react'
import { useBlocker } from 'react-router'
import { Button } from '../../ui/controls.tsx'
import { Dialog, DialogActions } from '../../ui/Dialog.tsx'

/** Asks before somebody leaves a page with changes that are not saved. */
export function LeaveGuard({ isDirty, isSaved }: {
  isDirty: boolean
  /** Set right before the page itself leads to another one, when a new render would come too late. */
  isSaved?: RefObject<boolean>
}) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => isDirty && !isSaved?.current && currentLocation.pathname !== nextLocation.pathname)

  // Closing the tab or loading the page again. Here only the browser may ask.
  useEffect(() => {
    if (!isDirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isDirty])

  if (blocker.state !== 'blocked') return null
  return (
    <Dialog title="Leave without saving?" onClose={() => blocker.reset()}>
      <p className="text-sm">What you changed here is not saved and will be lost.</p>
      <DialogActions>
        <Button look="danger" onClick={() => blocker.proceed()}>Leave</Button>
        <Button look="primary" onClick={() => blocker.reset()}>Stay</Button>
      </DialogActions>
    </Dialog>
  )
}
