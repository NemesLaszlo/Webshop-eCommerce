import { useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router'
import { useUser } from '../api/queries.ts'
import { signInPath } from '../lib/nextPage.ts'
import { NotFound } from '../ui/page.tsx'

/**
 * These only decide which page makes sense. What somebody may see or do is decided by the server, for every request.
 */
export const RequireUser = () => <Guard />
export const RequireAdmin = () => <Guard isAdminOnly />

function Guard({ isAdminOnly = false }: { isAdminOnly?: boolean }) {
  const user = useUser()
  const location = useLocation()
  // Only somebody who was signed in when the page opened has to read that this is over.
  const [wasSignedIn] = useState(user !== null)
  if (!user) return <Navigate to={signInPath(location)} replace state={{ hasSessionEnded: wasSignedIn }} />
  if (isAdminOnly && user.role !== 'admin') return <NotFound />
  // Another person gets a page of their own, without what the last one typed into it.
  return <Outlet key={user.id} />
}
