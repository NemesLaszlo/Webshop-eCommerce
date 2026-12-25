import { shipOrderDTO, type ShipOrderDTO } from '@webshop/shared'
import { useForm } from '../lib/useForm.ts'
import { Button, ErrorNote } from '../ui/controls.tsx'
import { Dialog, DialogActions } from '../ui/Dialog.tsx'
import { TextField } from '../ui/fields.tsx'

export function ShipDialog({ onShip, onClose }: { onShip: (input: ShipOrderDTO) => Promise<unknown>; onClose: () => void }) {
  const form = useForm(shipOrderDTO, { carrier: '', trackingNumber: '' }, onShip)
  // Closed in the middle, nobody would see whether it worked.
  const close = () => { if (!form.isBusy) onClose() }
  return (
    <Dialog title="Mark as shipped" onClose={close}>
      <form noValidate onSubmit={form.submit} className="space-y-4">
        <p className="text-sm">The customer gets an email with these details. This cannot be undone.</p>
        <TextField {...form.field('carrier')} label="Carrier" autoComplete="off" hint="Such as GLS or DHL." />
        <TextField {...form.field('trackingNumber')} label="Tracking number (optional)" autoComplete="off" />
        <ErrorNote>{form.error}</ErrorNote>
        <DialogActions>
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" look="primary" isBusy={form.isBusy}>Mark as shipped</Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}
