import { LayoutDashboard, LogIn, Package, ShoppingCart, User, type LucideIcon } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, ScrollRestoration, useLocation, useNavigation } from 'react-router'
import { useConfig, useUser } from '../api/queries.ts'
import { useCart } from '../lib/cart.ts'
import { whenOld } from '../ui/styles.ts'
import { Footer } from './Footer.tsx'

const NAV = 'inline-flex min-h-10 items-center gap-2 rounded-md px-2 text-sm transition-colors hover:bg-on-header/12 aria-[current=page]:bg-on-header/16 aria-[current=page]:font-semibold sm:px-3 pointer-coarse:min-h-11'

/** The header, the page and the footer. */
export function Layout() {
  const { name } = useConfig()
  const user = useUser()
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
    // The footer starts below the first screen, also on a short page. Otherwise it would jump when the content arrives.
    <>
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
        <header className="bg-header text-on-header [--focus:var(--header-focus)]">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-1 px-4 py-2">
            <Link to="/" className="mr-auto min-w-0 truncate rounded-md py-2 font-heading text-xl font-bold">{name}</Link>
            <nav aria-label="Shop" className="-mx-2 flex flex-wrap items-center sm:-mr-3 sm:gap-x-1">
              {user?.role === 'admin' && <NavItem to="/admin" icon={LayoutDashboard} name="Admin" />}
              {user && <NavItem to="/orders" icon={Package} name="Orders" />}
              {user ? <NavItem to="/account" icon={User} name="Account" /> : <NavItem to="/login" icon={LogIn} name="Sign in" />}
              <NavLink to="/cart" className={NAV}>
                <ShoppingCart size={18} aria-hidden />
                Cart
                <CartCount />
              </NavLink>
            </nav>
          </div>
        </header>
        <main
          id="main" ref={main} tabIndex={-1} aria-busy={isLoading}
          className={`mx-auto w-full max-w-6xl flex-1 px-4 pt-8 pb-16 outline-none ${whenOld(isLoading)}`}
        >
          <Outlet />
        </main>
      </div>
      <Footer />
      {/* A new filter is a new address, but the list should not jump. */}
      <ScrollRestoration getKey={({ pathname: path, key }) => (path === '/' ? path : key)} />
    </>
  )
}

function NavItem({ to, icon: Icon, name }: { to: string; icon: LucideIcon; name: string }) {
  // Without the icons, all of it fits next to each other on a phone.
  return <NavLink to={to} className={NAV}><Icon size={18} aria-hidden className="max-sm:hidden" />{name}</NavLink>
}

/** Moves for a moment when the number changes, but not when the page opens. */
function CartCount() {
  const itemCount = useCart().reduce((sum, item) => sum + item.quantity, 0)
  const [last, setLast] = useState({ itemCount, isNew: false })
  if (last.itemCount !== itemCount) setLast({ itemCount, isNew: true })
  if (itemCount === 0) return null
  return (
    <span
      // A new element, so that the motion starts again.
      key={itemCount}
      className={`min-w-5 rounded-full bg-count px-1.5 text-center text-xs leading-5 font-semibold text-on-count tabular-nums ${last.isNew ? 'animate-pop' : ''}`}
    >
      {itemCount}<span className="sr-only">{itemCount === 1 ? ' item' : ' items'}</span>
    </span>
  )
}
