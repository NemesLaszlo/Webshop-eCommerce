import { POLICY_TITLES, type AdminPolicySummaryDTO } from '@webshop/shared'
import { CircleCheck, FlaskConical, PenLine } from 'lucide-react'
import { Link } from 'react-router'
import { formatDate } from '../../../lib/format.ts'
import { Badge } from '../../../ui/toned.tsx'
import { CELL, ROW, ROW_LINK } from '../../components/tableStyles.ts'

export function PageRow({ page }: { page: AdminPolicySummaryDTO }) {
  return (
    <tr role="row" className={ROW}>
      <td role="cell" className={CELL}><Link to={`/admin/pages/${page.slug}`} className={ROW_LINK}>{POLICY_TITLES[page.slug]}</Link></td>
      <td role="cell" className={`${CELL} max-md:text-right`}><PageStatus page={page} /></td>
      <td role="cell" className={`${CELL} text-muted [overflow-wrap:anywhere] max-md:col-span-2`}>
        {page.isDemo
          ? 'Hidden while the shop is online'
          : page.publishedAt ? `Version ${page.version}, ${formatDate(page.publishedAt)}, by ${page.publishedBy}` : 'Never published'}
      </td>
    </tr>
  )
}

function PageStatus({ page: { hasText, isDemo } }: { page: AdminPolicySummaryDTO }) {
  if (!hasText) return <Badge look={{ tone: 'amber', icon: PenLine }}>Empty</Badge>
  return isDemo ? <Badge look={{ tone: 'blue', icon: FlaskConical }}>Demo text</Badge> : <Badge look={{ tone: 'green', icon: CircleCheck }}>Published</Badge>
}
