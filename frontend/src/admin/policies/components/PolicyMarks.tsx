const MARKS = [
  ['# Returns by post', 'A heading'],
  ['## Costs', 'A smaller heading'],
  ['- within 14 days', 'An item of a list'],
  ['**important**', 'Bold text'],
  ['https://example.com', 'A link. It always shows its address'],
  ['help@example.com', 'A link that opens the mail program'],
] as const

/** What an admin can type besides plain text. `parsePolicyText` reads it. */
export function PolicyMarks() {
  return (
    <section aria-labelledby="marks" className="mt-5 rounded-lg bg-sunken px-4 py-3 text-sm">
      <h2 id="marks" className="font-medium">What you can type</h2>
      <dl className="mt-2 grid gap-x-8 gap-y-1.5 sm:grid-cols-2">
        {MARKS.map(([typed, meaning]) => (
          <div key={typed} className="flex gap-x-3">
            <dt className="w-40 shrink-0 font-mono text-[0.8125rem] leading-5">{typed}</dt><dd className="min-w-0 text-muted">{meaning}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-muted">An empty line starts a new paragraph. Everything else stays as you type it.</p>
    </section>
  )
}
