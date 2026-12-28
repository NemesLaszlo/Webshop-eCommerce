import type { ReactNode } from 'react'
import { CARD } from '../../ui/styles.ts'

interface Column {
  title: string
  isNumber?: boolean
}

/** The roles are written out, because browsers forget them when the rows become cards. */
export function Table({ label, columns, children }: { label: string; columns: Column[]; children: ReactNode }) {
  return (
    <div className={`${CARD} overflow-hidden`}>
      <table role="table" aria-label={label} className="w-full text-sm max-md:block">
        <thead role="rowgroup" className="max-md:sr-only">
          <tr role="row">
            {columns.map(({ title, isNumber }) => (
              <th key={title} role="columnheader" scope="col" className={`bg-sunken/70 px-4 py-2.5 font-medium whitespace-nowrap text-muted ${isNumber ? 'text-right' : 'text-left'}`}>{title}</th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="max-md:block">{children}</tbody>
      </table>
    </div>
  )
}
