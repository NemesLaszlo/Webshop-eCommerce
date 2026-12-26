import { ChartColumn, FileText, Package, Tag, Users } from 'lucide-react'
import { NavLink, Outlet } from 'react-router'

const PAGES = [
  ['/admin', 'Overview', ChartColumn], ['/admin/orders', 'Orders', Package], ['/admin/products', 'Products', Tag], ['/admin/users', 'Users', Users],
  ['/admin/pages', 'Pages', FileText],
] as const

export function AdminLayout() {
  return (
    <>
      <nav aria-label="Admin" className="mb-6 flex overflow-x-auto sm:gap-1 border-b border-line">
        {PAGES.map(([to, name, Icon]) => (
          <NavLink
            key={to} to={to} end={to === '/admin'}
            className="-mb-px inline-flex min-h-11 items-center gap-2 border-b-2 border-transparent px-2 text-sm sm:px-3 text-muted -outline-offset-2 transition-colors hover:text-ink aria-[current=page]:border-accent aria-[current=page]:font-semibold aria-[current=page]:text-accent"
          >
            <Icon size={17} aria-hidden className="max-sm:hidden" />{name}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </>
  )
}
