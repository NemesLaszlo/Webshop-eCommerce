import { NavLink, Outlet } from 'react-router'

const PAGES = [['/admin', 'Overview'], ['/admin/orders', 'Orders'], ['/admin/products', 'Products'], ['/admin/users', 'Users']] as const

export function AdminLayout() {
  return (
    <>
      <nav aria-label="Admin" className="mb-6 flex gap-1 overflow-x-auto border-b border-line">
        {PAGES.map(([to, name]) => (
          <NavLink
            key={to} to={to} end={to === '/admin'}
            className="-mb-px inline-flex min-h-11 items-center border-b-2 border-transparent px-3 text-sm text-muted -outline-offset-2 hover:text-ink aria-[current=page]:border-accent aria-[current=page]:font-medium aria-[current=page]:text-ink"
          >
            {name}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </>
  )
}
