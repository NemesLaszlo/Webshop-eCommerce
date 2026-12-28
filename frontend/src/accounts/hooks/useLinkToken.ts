import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { focusMain } from '../../lib/focus.ts'

/** The token of the link from an email that led to this page. Empty when there is none, also after the page was loaded again. */
export function useLinkToken(): string {
  const { hash, pathname } = useLocation()
  const navigate = useNavigate()
  const [token, setToken] = useState(hash.slice(1))
  // A second link that is opened in the same tab only changes this part of the address.
  if (hash.length > 1 && hash.slice(1) !== token) setToken(hash.slice(1))
  // Whoever has the token can use the link, so it must not stay in the history or in a picture of the screen.
  useEffect(() => {
    if (hash) void navigate(pathname, { replace: true })
  }, [hash, pathname, navigate])
  // To the browser, a second link is the same page, so nothing else moves the focus to the new form.
  const shownToken = useRef(token)
  useEffect(() => {
    if (shownToken.current === token) return
    shownToken.current = token
    focusMain()
  }, [token])
  return token
}
