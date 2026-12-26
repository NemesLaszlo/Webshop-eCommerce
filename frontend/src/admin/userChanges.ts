import type { AdminUserDTO, UpdateUserDTO } from '@webshop/shared'

/** A change that waits for a yes. */
export interface Change {
  user: AdminUserDTO
  /** Only what changes. Another admin may have changed the rest since the list was loaded. */
  to: UpdateUserDTO
  title: string
  action: string
  text: string
  isDangerous?: boolean
}

/** Makes an admin a customer, and the other way round. */
export const changeRole = (user: AdminUserDTO): Change => (user.role === 'admin'
  ? {
    user, to: { role: 'customer' }, title: 'Take the admin rights away?', action: 'Make customer',
    text: `${user.name} (${user.email}) can no longer open the admin pages, but can still buy.`,
  }
  : {
    user, to: { role: 'admin' }, title: 'Make this person an admin?', action: 'Make admin',
    text: `${user.name} (${user.email}) will see all orders and customers, and can refund, change products and block accounts.`,
  })
export const changeBlock = (user: AdminUserDTO): Change => (user.isBlocked
  ? { user, to: { isBlocked: false }, title: 'Unblock this account?', action: 'Unblock', text: `${user.name} (${user.email}) can sign in again.` }
  : {
    user, to: { isBlocked: true }, title: 'Block this account?', action: 'Block', isDangerous: true,
    text: `${user.name} (${user.email}) is signed out everywhere and cannot sign in. Orders that were placed stay as they are.`,
  })
