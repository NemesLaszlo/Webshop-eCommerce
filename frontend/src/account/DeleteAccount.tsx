import { api, deleteAccountDTO } from '@webshop/shared'
import { call } from '../api/client.ts'
import { placeError } from '../lib/placeError.ts'
import { reword } from '../lib/reword.ts'
import { useForm } from '../lib/useForm.ts'
import { Button, ErrorNote } from '../ui/controls.tsx'
import { Dialog, DialogActions } from '../ui/Dialog.tsx'
import { PasswordField } from '../ui/fields.tsx'

const MESSAGES = {
  'payment.in_progress': 'Your bank is still working on the payment of an order. You can delete your account when that is done.',
  'payment.unavailable': 'An order that is not paid could not be cancelled, because the payment service does not answer. Please try again in a minute.',
}

export function DeleteAccount({ onClose, onDeleted }: { onClose: () => void; onDeleted: () => Promise<void> }) {
  const form = useForm(deleteAccountDTO, { password: '' }, async (body) => {
    await call(api.account.delete, { body }).catch(reword(MESSAGES)).catch(placeError({ 'account.wrong_password': 'password' }))
    await onDeleted()
  })
  return (
    <Dialog title="Delete your account?" onClose={onClose}>
      <form noValidate onSubmit={form.submit}>
        <div className="space-y-4 text-sm">
          <p>This cannot be undone.</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Your orders stay with your name and address, because the law asks shops to keep their books.</li>
            <li>Your reviews stay without your name.</li>
            <li>An order that is not paid is cancelled.</li>
          </ul>
          <PasswordField {...form.field('password')} label="Your password" autoComplete="current-password" maxLength={200} />
          <ErrorNote>{form.error}</ErrorNote>
        </div>
        <DialogActions>
          <Button onClick={onClose}>Keep account</Button>
          <Button type="submit" look="danger" isBusy={form.isBusy}>Delete account</Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}
