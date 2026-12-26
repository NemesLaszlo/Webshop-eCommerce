import { usePolicyVersions } from '../api/queries.ts'
import { OutsideLink } from './controls.tsx'

/** "write to us" in a sentence, with a link when the shop has a page that says how. It opens in a new tab, so that nothing typed is lost. */
export const WriteToUs = () => (usePolicyVersions().contact ? <OutsideLink href="/contact">write to us</OutsideLink> : 'write to us')
