import { Navigate, Outlet, useLocation } from 'react-router'
import { useUser } from '../api/queries.ts'
import { NotFound } from '../ui/page.tsx'

/**
 * These only decide which page makes sense. What somebody may see or do is decided by the server, for every request.
 */
export function RequireUser() {
  const user = useUser()
  const { pathname, search } = useLocation()
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />
  return <Outlet />
}

export function RequireAdmin() {
  const user = useUser()
  const { pathname, search } = useLocation()
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />
  return user.role === 'admin' ? <Outlet /> : <NotFound />
}
