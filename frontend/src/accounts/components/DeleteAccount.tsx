import { api, deleteAccountDTO } from '@webshop/shared'
import { call } from '../../api/client.ts'
import { useConfig } from '../../api/queries.ts'
import { useForm } from '../../hooks/useForm.ts'
import { count } from '../../lib/format.ts'
import { placeError, reword } from '../../lib/serverErrors.ts'
import { Button, ErrorNote } from '../../ui/controls.tsx'
import { CloseButton, Dialog, DialogActions } from '../../ui/Dialog.tsx'
import { PasswordField } from '../../ui/fields.tsx'

const MESSAGES = {
  'payment.in_progress': 'Your bank is still working on the payment of an order. You can delete your account when that is done.',
  'payment.unavailable': 'An order that is not paid could not be canceled, because the payment service does not answer. Please try again in a minute.',
}

export function DeleteAccount({ onClose, onDeleted }: { onClose: () => void; onDeleted: () => Promise<void> }) {
  const { keepOrderDataYears } = useConfig()
  const form = useForm(deleteAccountDTO, { password: '' }, async (body) => {
    await call(api.account.delete, { body }).catch(reword(MESSAGES)).catch(placeError({ 'account.wrong_password': 'password' }))
    await onDeleted()
  })
  return (
    <Dialog title="Delete your account?" isBusy={form.isBusy} onClose={onClose}>
      <form noValidate onSubmit={form.submit}>
        <div className="space-y-4 text-sm">
          <p>This cannot be undone.</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Your orders stay, because shops have to keep their books. Your name, email and shipping address, except the country, are
              removed from an order {count(keepOrderDataYears, 'full calendar year')} after the year in which you ordered.
            </li>
            <li>Your reviews stay without your name.</li>
            <li>An order that is not paid is canceled.</li>
          </ul>
          <PasswordField {...form.field('password')} label="Your password" autoComplete="current-password" />
          <ErrorNote>{form.error}</ErrorNote>
        </div>
        <DialogActions>
          <CloseButton>Keep account</CloseButton>
          <Button type="submit" look="danger" isBusy={form.isBusy}>Delete account</Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}
