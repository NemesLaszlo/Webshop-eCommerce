/** A piece of a line. `bold` holds pieces, because an address can stand in it too. */
export type PolicyPart =
  | { type: 'text'; text: string }
  | { type: 'bold'; parts: PolicyPart[] }
  | { type: 'link'; href: string }
  | { type: 'email'; address: string }

export type PolicyBlock =
  | { type: 'heading'; level: 2 | 3; parts: PolicyPart[] }
  | { type: 'paragraph'; parts: PolicyPart[] }
  | { type: 'list'; items: PolicyPart[][] }

/** Longer ones stay text. */
const MAX_LINK_LENGTH = 2_000
const MAX_EMAIL_LENGTH = 254
/** What can stand around an address without being a part of it. */
const BEFORE_ADDRESS = '([{<"\'“‘„'
const AFTER_ADDRESS = '.,;:!?)]}>"\'”’…'

/**
 * Makes blocks of the text of a policy page. The marks are in the help of the editor; everything else stays as it was typed.
 *
 * It goes over the text once and never looks for the end of something a second time, so no text can make it slow. The editor runs it at
 * every key.
 */
export function parsePolicyText(text: string): PolicyBlock[] {
  const blocks: PolicyBlock[] = []
  /** The block that the next line can still belong to. An empty line ends it. */
  let open: PolicyBlock | undefined
  const start = (block: PolicyBlock) => {
    blocks.push(block)
    open = block
  }
  for (const line of text.replace(/\r\n?/g, '\n').replaceAll('\t', ' ').split('\n')) {
    const content = line.trimEnd()
    if (!content) open = undefined
    else if (content.startsWith('# ')) start({ type: 'heading', level: 2, parts: parseLine(content.slice(2)) })
    else if (content.startsWith('## ')) start({ type: 'heading', level: 3, parts: parseLine(content.slice(3)) })
    else if (content.startsWith('- ')) {
      const item = parseLine(content.slice(2))
      if (open?.type === 'list') open.items.push(item)
      else start({ type: 'list', items: [item] })
    } else if (open?.type === 'paragraph') {
      addText(open.parts, '\n')
      for (const part of parseLine(content.trimStart())) add(open.parts, part)
    } else start({ type: 'paragraph', parts: parseLine(content.trimStart()) })
  }
  return blocks
}

function add(parts: PolicyPart[], part: PolicyPart): void {
  if (part.type === 'text') addText(parts, part.text)
  else parts.push(part)
}

function addText(parts: PolicyPart[], text: string): void {
  const last = parts.at(-1)
  if (last?.type === 'text') last.text += text
  else if (text) parts.push({ type: 'text', text })
}

function parseLine(line: string): PolicyPart[] {
  const parts: PolicyPart[] = []
  /** What came since a `**` that is not closed yet. */
  let bold: PolicyPart[] | undefined
  const pieces = line.split('**')
  pieces.forEach((piece, i) => {
    if (i > 0) {
      const before = pieces[i - 1] ?? ''
      if (bold && before && !before.endsWith(' ')) {
        parts.push({ type: 'bold', parts: bold })
        bold = undefined
      } else if (!bold && piece && !piece.startsWith(' ')) bold = []
      else addText(bold ?? parts, '**')
    }
    // The spaces between the words are in the list too.
    for (const word of piece.split(/(\s+)/)) addWord(bold ?? parts, word)
  })
  if (bold) {
    addText(parts, '**')
    for (const part of bold) add(parts, part)
  }
  return parts
}

/** An address counts only when it is the whole word, apart from the punctuation around it. So `[text](https://…)` stays text. */
function addWord(parts: PolicyPart[], word: string): void {
  let start = 0
  while (start < word.length && BEFORE_ADDRESS.includes(word.charAt(start))) start++
  const found = word.startsWith('https://', start) ? findLink(word, start) : findEmail(word, start)
  if (!found) return addText(parts, word)
  addText(parts, word.slice(0, start))
  parts.push(found.part)
  addText(parts, word.slice(found.end))
}

function findLink(word: string, start: number): { part: PolicyPart; end: number } | undefined {
  let end = word.length
  while (end > start && AFTER_ADDRESS.includes(word.charAt(end - 1))) end--
  if (end - start > MAX_LINK_LENGTH) return undefined
  const href = word.slice(start, end)
  // With a name in front of an @, `https://bank.example@other.example` would look like the address of the bank.
  const url = URL.parse(href)
  return url?.protocol === 'https:' && !url.username && !url.password ? { part: { type: 'link', href }, end } : undefined
}

function findEmail(word: string, start: number): { part: PolicyPart; end: number } | undefined {
  const at = word.indexOf('@', start)
  if (at < 0 || !/^[\w.+'-]+$/.test(word.slice(start, at))) return undefined
  let end = at + 1
  while (end < word.length && /[a-z0-9.-]/i.test(word.charAt(end))) end++
  // Another @ or a letter that no such address has: then this is something else, and half of it must not become a link.
  if (/[\p{L}\p{N}@_]/u.test(word.charAt(end))) return undefined
  // The end of a sentence.
  while (/[.-]/.test(word.charAt(end - 1))) end--
  const isDomain = word.slice(at + 1, end).split('.').length > 1 && !word.slice(at, end).includes('@.') && !word.slice(at, end).includes('..')
  return isDomain && end - start <= MAX_EMAIL_LENGTH ? { part: { type: 'email', address: word.slice(start, end) }, end } : undefined
}