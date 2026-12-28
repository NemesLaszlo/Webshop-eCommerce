/** Plain text. Line breaks stay, and lines that start with "- " become a list. */
export function Description({ text }: { text: string }) {
  const blocks: { isList: boolean; lines: string[] }[] = []
  for (const line of text.split(/\r?\n/)) {
    const isList = line.startsWith('- ')
    const last = blocks.at(-1)
    const content = isList ? line.slice(2) : line
    if (last?.isList === isList) last.lines.push(content)
    else blocks.push({ isList, lines: [content] })
  }
  return (
    <section aria-label="Description" className="mt-8 max-w-prose space-y-3 border-t border-line pt-6 text-sm leading-relaxed [overflow-wrap:anywhere]">
      {blocks.map(({ isList, lines }, i) => {
        if (isList) return <ul key={i} className="list-disc space-y-1 pl-5">{lines.map((line, j) => <li key={j}>{line}</li>)}</ul>
        const paragraph = lines.join('\n').trim()
        return paragraph && <p key={i} className="whitespace-pre-line">{paragraph}</p>
      })}
    </section>
  )
}
