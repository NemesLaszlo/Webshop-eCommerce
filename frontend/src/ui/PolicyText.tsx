import { memo } from 'react'
import { parsePolicyText, type PolicyBlock, type PolicyPart } from '../lib/policyText.ts'
import { MailLink, OutsideLink } from './controls.tsx'

/**
 * The text of a policy page. It becomes elements and never HTML, so nothing that an admin types can run in the browser of a customer.
 * The page around it has the `h1`. The editor shows the same component as its preview; `memo` lets the typing go first there.
 */
export const PolicyText = memo(function PolicyText({ text }: { text: string }) {
  return (
    <div className="space-y-4 leading-relaxed [overflow-wrap:anywhere]">
      {parsePolicyText(text).map((block, i) => <Block key={i} block={block} />)}
    </div>
  )
})

function Block({ block }: { block: PolicyBlock }) {
  if (block.type === 'list') {
    return <ul className="list-disc space-y-1 pl-5 marker:text-muted">{block.items.map((parts, i) => <li key={i}><Parts parts={parts} /></li>)}</ul>
  }
  if (block.type === 'paragraph') return <p className="whitespace-pre-line"><Parts parts={block.parts} /></p>
  return block.level === 2
    ? <h2 className="font-heading text-xl leading-snug font-bold not-first:pt-4"><Parts parts={block.parts} /></h2>
    : <h3 className="font-heading text-lg leading-snug font-bold not-first:pt-1"><Parts parts={block.parts} /></h3>
}

const Parts = ({ parts }: { parts: PolicyPart[] }) => parts.map((part, i) => <Part key={i} part={part} />)

function Part({ part }: { part: PolicyPart }) {
  switch (part.type) {
    case 'text': return part.text
    case 'bold': return <strong className="font-semibold"><Parts parts={part.parts} /></strong>
    case 'link': return <OutsideLink href={part.href}>{part.href}</OutsideLink>
    case 'email': return <MailLink address={part.address} />
  }
}
