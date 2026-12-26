import { ShoppingCart } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { Link, NavLink, Outlet, ScrollRestoration, useLocation, useNavigation } from 'react-router'
import { useConfig, useUser } from '../api/queries.ts'
import { useCart } from '../lib/cart.ts'
import { whenOld } from '../ui/styles.ts'

const NAV = 'inline-flex min-h-10 items-center gap-2 rounded-md px-2.5 text-sm hover:bg-ink/8 aria-[current=page]:font-semibold pointer-coarse:min-h-11'

/** The header, the page and the footer. */
export function Layout() {
  const { name } = useConfig()
  const user = useUser()
  const itemCount = useCart().reduce((sum, item) => sum + item.quantity, 0)
  const main = useRef<HTMLElement>(null)
  const { pathname } = useLocation()
  const isLoading = useNavigation().state === 'loading'

  // A screen reader stays where it was when only a part of the page changes, so the new page takes the focus. It does so
  // together with its first picture: a moment later, it would take the focus out of a field that somebody has just clicked.
  const shownPath = useRef(pathname)
  useLayoutEffect(() => {
    if (shownPath.current === pathname) return
    shownPath.current = pathname
    main.current?.focus({ preventScroll: true })
  }, [pathname])

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-10 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2"
        // The address must not change: on the page for a new password, what stands behind the # is its token.
        onClick={(event) => {
          event.preventDefault()
          main.current?.focus()
        }}
      >
        Skip to the content
      </a>
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-1 px-4 py-2">
          <Link to="/" className="mr-auto min-w-0 truncate py-2 text-lg font-semibold tracking-tight">{name}</Link>
          <nav aria-label="Shop" className="flex flex-wrap items-center gap-x-1">
            {user?.role === 'admin' && <NavLink to="/admin" className={NAV}>Admin</NavLink>}
            {user && <NavLink to="/orders" className={NAV}>Orders</NavLink>}
            {user ? <NavLink to="/account" className={NAV}>Account</NavLink> : <NavLink to="/login" className={NAV}>Sign in</NavLink>}
            <NavLink to="/cart" className={NAV}>
              <ShoppingCart size={18} aria-hidden />
              Cart
              {itemCount > 0 && (
                <span className="min-w-5 rounded-full bg-accent px-1.5 text-center text-xs leading-5 font-medium text-on-accent tabular-nums">
                  {itemCount}<span className="sr-only">{itemCount === 1 ? ' item' : ' items'}</span>
                </span>
              )}
            </NavLink>
          </nav>
        </div>
      </header>
      <main id="main" ref={main} tabIndex={-1} aria-busy={isLoading} className={`mx-auto w-full max-w-6xl flex-1 px-4 py-8 outline-none ${whenOld(isLoading)}`}>
        <Outlet />
      </main>
      <footer className="border-t border-line">
        <p className="mx-auto max-w-6xl px-4 py-6 text-sm text-muted">{name}. All prices include tax.</p>
      </footer>
      {/* A new filter is a new address, but the list should not jump. */}
      <ScrollRestoration getKey={({ pathname: path, key }) => (path === '/' ? path : key)} />
    </div>
  )
}
