import { POLICY_SLUGS } from '@webshop/shared'
import { useParams } from 'react-router'
import { NotFound } from '../../../ui/page.tsx'
import { EditPage } from '../components/EditPage.tsx'

export function Component() {
  const { slug } = useParams()
  const known = POLICY_SLUGS.find((name) => name === slug)
  // With a key, so that nothing of one page stays when the address leads to another.
  return known ? <EditPage key={known} slug={known} /> : <NotFound />
}
