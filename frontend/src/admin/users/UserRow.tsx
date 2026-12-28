import type { AdminUserDTO } from '@webshop/shared'
import { Ban, CircleCheck, ShieldCheck, User } from 'lucide-react'
import { useUser } from '../../api/queries.ts'
import { formatDate } from '../../lib/format.ts'
import { Button } from '../../ui/controls.tsx'
import { Badge } from '../../ui/toned.tsx'
import { CELL, ROW } from '../components/tableStyles.ts'
import { changeBlock, changeRole, type Change } from './userChanges.ts'

export function UserRow({ user, onChange }: { user: AdminUserDTO; onChange: (change: Change) => void }) {
  const isOwn = useUser()?.id === user.id
  return (
    <tr role="row" className={ROW}>
      <td role="cell" className={`${CELL} [overflow-wrap:anywhere] max-md:col-span-2`}>
        <span className="font-medium">{user.name}</span>
        <span className="block text-muted">{user.email}</span>
      </td>
      <td role="cell" className={CELL}>
        {user.role === 'admin' ? <Badge look={{ tone: 'violet', icon: ShieldCheck }}>Admin</Badge> : <Badge look={{ tone: 'gray', icon: User }}>Customer</Badge>}
      </td>
      <td role="cell" className={`${CELL} max-md:text-right`}>
        {user.isBlocked ? <Badge look={{ tone: 'red', icon: Ban }}>Blocked</Badge> : <Badge look={{ tone: 'green', icon: CircleCheck }}>Active</Badge>}
      </td>
      <td role="cell" className={`${CELL} whitespace-nowrap text-muted max-md:col-span-2`}><span className="md:hidden">Since </span>{formatDate(user.createdAt)}</td>
      <td role="cell" className={`${CELL} max-md:col-span-2 max-md:mt-2`}>
        {/* Nobody can take the rights or the account away from themselves by accident. Another admin can do it. */}
        {isOwn
          ? <p className="text-muted md:text-right">This is you</p>
          : (
            <div className="flex flex-wrap gap-2 md:flex-nowrap md:justify-end">
              {[changeRole(user), changeBlock(user)].map((change, i) => (
                <Button key={i} aria-label={`${change.action}: ${user.name}`} onClick={() => onChange(change)}>{change.action}</Button>
              ))}
            </div>
          )}
      </td>
    </tr>
  )
}
