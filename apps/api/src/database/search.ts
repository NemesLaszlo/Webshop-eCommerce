/** Small letters without accents, so that "cipo" finds "Cipő". */
export const normalizeText = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

/** The text anywhere in a field. What a person typed is never read as a pattern. */
export const containsText = (text: string): RegExp => new RegExp(RegExp.escape(text), 'i')

/** Every word has to be there, in any order. */
export const containsAllWords = (search: string): RegExp[] =>
  normalizeText(search).split(/\s+/).filter(Boolean).slice(0, 10).map((word) => new RegExp(RegExp.escape(word)))
