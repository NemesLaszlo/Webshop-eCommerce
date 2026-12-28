import { describe, expect, it } from 'vitest'
import { parsePolicyText, type PolicyBlock, type PolicyPart } from '../../src/lib/policyText.ts'

const text = (value: string): PolicyPart => ({ type: 'text', text: value })
const link = (href: string): PolicyPart => ({ type: 'link', href })
const email = (address: string): PolicyPart => ({ type: 'email', address })
const bold = (...parts: PolicyPart[]): PolicyPart => ({ type: 'bold', parts })
const paragraph = (...parts: PolicyPart[]): PolicyBlock => ({ type: 'paragraph', parts })

/** What stands in the only paragraph of a text. */
function partsOf(line: string): PolicyPart[] {
  const [block, ...others] = parsePolicyText(line)
  if (block?.type !== 'paragraph' || others.length > 0) throw new Error('This is not one paragraph')
  return block.parts
}

describe('the marks of a policy page', () => {
  it('make headings, lists and paragraphs', () => {
    expect(parsePolicyText('# Returns by post\nSend it back\nto us.\n\n\nThank you.\n## Costs\n- within 14 days\n- **no** costs\nThe end.')).toEqual([
      { type: 'heading', level: 2, parts: [text('Returns by post')] },
      paragraph(text('Send it back\nto us.')),
      paragraph(text('Thank you.')),
      { type: 'heading', level: 3, parts: [text('Costs')] },
      { type: 'list', items: [[text('within 14 days')], [bold(text('no')), text(' costs')]] },
      paragraph(text('The end.')),
    ])
  })

  it('make bold text, also around an address', () => {
    expect(partsOf('Within **14 days**, to **help@example.com**.')).toEqual([
      text('Within '), bold(text('14 days')), text(', to '), bold(email('help@example.com')), text('.'),
    ])
  })

  it.each([
    'It starts **here and never ends', 'Two ** alone ** here', '****', '***', '**', '#Heading', '-item', '#', '# ', '-', '- ', '### Deep', '3.2 A clause', '  - indented', '2 * 3 * 4',
  ])('leave "%s" as it was typed', (line) => {
    expect(parsePolicyText(line)).toEqual([paragraph(text(line.trim()))])
  })

  it('make nothing of empty lines and of lines of spaces', () => {
    expect(parsePolicyText('')).toEqual([])
    expect(parsePolicyText('One\n   \n \t \nTwo\n\n')).toEqual([paragraph(text('One')), paragraph(text('Two'))])
  })

  it('read Windows line breaks and tabs', () => {
    expect(parsePolicyText('One\r\ntwo\tthree\r\n\r\n- Four')).toEqual([paragraph(text('One\ntwo three')), { type: 'list', items: [[text('Four')]] }])
  })

  it.each(['\v', '\f', '\u0085', '\u2028', '\u2029'])('read %j as a line break, as the server stores it', (character) => {
    expect(parsePolicyText(`One${character}two${character}${character}- Three`)).toEqual([paragraph(text('One\ntwo')), { type: 'list', items: [[text('Three')]] }])
  })
})

describe('addresses in a policy page', () => {
  it('end before the punctuation around them', () => {
    expect(partsOf('Use https://example.com/form?a=1&b=2.')).toEqual([text('Use '), link('https://example.com/form?a=1&b=2'), text('.')])
    expect(partsOf('The form (https://example.com/form), or (help@example.com).')).toEqual([
      text('The form ('), link('https://example.com/form'), text('), or ('), email('help@example.com'), text(').'),
    ])
    expect(partsOf('"https://example.com/"')).toEqual([text('"'), link('https://example.com/'), text('"')])
  })

  it('keep a bracket that belongs to them', () => {
    const address = 'https://en.wikipedia.org/wiki/Return_(product)'
    expect(partsOf(`See ${address}.`)).toEqual([text('See '), link(address), text('.')])
    expect(partsOf(`(see ${address}).`)).toEqual([text('(see '), link(address), text(').')])
    expect(partsOf(`(${address})`)).toEqual([text('('), link(address), text(')')])
  })

  it('may have capital letters', () => {
    expect(partsOf('https://Example.com/Form')).toEqual([link('https://Example.com/Form')])
  })

  it.each([
    ['a slash that is none', 'https://bank.example\u2215login.evil.example/'], ['a Cyrillic letter', 'https://\u0430pple.com/'], ['a wide letter', 'https://\uff41pple.com/'],
    ['a backslash', 'https://bank.example\\@evil.example/'], ['a number instead of a name', 'https://2130706433/'],
  ])('stay text when they show another host than they open, as with %s', (_, address) => {
    expect(partsOf(address)).toEqual([text(address)])
  })

  it('never put more than the address into an email', () => {
    expect(partsOf('help@example.com?subject=Hi&body=x')).toEqual([email('help@example.com'), text('?subject=Hi&body=x')])
  })

  it.each([
    '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '[x](javascript:alert(1))', 'javascript:alert(1)', '[x](https://example.com)',
    'http://example.com', 'ftp://example.com', 'data:text/html,x', '//example.com', 'HTTPS//example.com', 'https://', 'https://?', 'https://bank.example@other.example/',
    'a@b', '@example.com', 'a@.com', 'a@example..com', 'a@b.com@example.com', 'mailto:help@example.com', 'a%0d@example.com', 'help@shop.exämple',
  ])('are not made of "%s"', (line) => {
    expect(parsePolicyText(line)).toEqual([paragraph(text(line))])
  })

  it('have a longest length', () => {
    const address = (length: number) => 'https://example.com/'.padEnd(length, 'a')
    const mail = (length: number) => '@example.com'.padStart(length, 'a')
    expect(partsOf(address(2_000))).toEqual([link(address(2_000))])
    expect(partsOf(address(2_001))).toEqual([text(address(2_001))])
    expect(partsOf(mail(254))).toEqual([email(mail(254))])
    expect(partsOf(mail(255))).toEqual([text(mail(255))])
  })
})

describe('a very long text', () => {
  // A parser that tries again from an earlier place needs minutes for these.
  const LENGTH = 300_000
  it.each(['a', '*', 'a@', '**', '**a', 'a@a.', 'https://', '(', ')', '()', '.', '- ', '# ', ' ', '\n', '- a\n', 'a\n'])('of "%s" is read in under a second', (piece) => {
    for (const long of [piece.repeat(LENGTH / piece.length), `${piece} `.repeat(LENGTH / (piece.length + 1)), `https://${piece.repeat(LENGTH / piece.length)}`]) {
      const start = performance.now()
      parsePolicyText(long)
      expect(performance.now() - start).toBeLessThan(1_000)
    }
  })
})