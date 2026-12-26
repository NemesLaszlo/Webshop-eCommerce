import { toPlainLines } from '@webshop/shared'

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

const HTTPS = 'https://'
/** Longer ones stay text. */
const MAX_LINK_LENGTH = 2_000
const MAX_EMAIL_LENGTH = 254
/** What can stand around an address without being a part of it. */
const BEFORE_ADDRESS = '([{<"\'“‘„'
const AFTER_ADDRESS = '.,;:!?)]}>"\'”’…'
const BRACKETS = new Map([['(', ')'], ['[', ']'], ['{', '}']])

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
  for (const line of toPlainLines(text).split('\n')) {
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
  const found = word.startsWith(HTTPS, start) ? findLink(word, start) : findEmail(word, start)
  if (!found) return addText(parts, word)
  addText(parts, word.slice(0, start))
  parts.push(found.part)
  addText(parts, word.slice(found.end))
}

function findLink(word: string, start: number): { part: PolicyPart; end: number } | undefined {
  let end = start
  /** The brackets that the address has opened. The one that closes the last of them belongs to it, as in `/wiki/Return_(product)`. */
  const open: string[] = []
  for (let i = start; i < word.length; i++) {
    const char = word.charAt(i)
    const closing = BRACKETS.get(char)
    if (closing) open.push(closing)
    const isOwn = open.at(-1) === char
    if (isOwn) open.pop()
    if (isOwn || !AFTER_ADDRESS.includes(char)) end = i + 1
  }
  const href = word.slice(start, end)
  if (href.length > MAX_LINK_LENGTH || !URL.canParse(href)) return undefined
  // Only when people read the name that the browser opens. `https://bank.example@evil.example` opens the second one, and there are letters
  // and slashes from other scripts that look like ours.
  const { host } = new URL(href)
  const [shown, next] = [href.slice(HTTPS.length, HTTPS.length + host.length), href.charAt(HTTPS.length + host.length)]
  return shown.toLowerCase() === host && '/?#'.includes(next) ? { part: { type: 'link', href }, end } : undefined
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