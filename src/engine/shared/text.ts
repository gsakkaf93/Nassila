const ARABIC_DIACRITICS_AND_TATWEEL_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u0640]/g
const ARABIC_ALEF_VARIANTS_RE = /[\u0622\u0623\u0625\u0671]/g
const ARABIC_YEH_VARIANTS_RE = /[\u0649\u06CC]/g
const ARABIC_TEH_MARBUTA_RE = /\u0629/g
const ARABIC_SCRIPT_RE = /\p{Script=Arabic}/u
const LEADING_ARABIC_AL_RE = /^\u0627\u0644(?=\S{2,})/

/** Lowercase, strip non-alphanumeric except spaces, collapse whitespace (matches duplicate-detection normalization). */
export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Fold Arabic orthographic variants (Alef, Ya, Ta Marbuta, tashkeel, tatweel) for script-safe matching. */
export function foldArabicOrthography(s: string): string {
  return s
    .replace(ARABIC_DIACRITICS_AND_TATWEEL_RE, '')
    .replace(ARABIC_ALEF_VARIANTS_RE, '\u0627')
    .replace(ARABIC_YEH_VARIANTS_RE, '\u064A')
    .replace(ARABIC_TEH_MARBUTA_RE, '\u0647')
}

/** Unicode-aware normalization preserving Arabic & all Unicode letters + ASCII digits. */
export function normalizeUnicodeText(s: string): string {
  return foldArabicOrthography(foldArabicIndicDigits(s))
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^\p{L}0-9\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Strip HTML, fold Unicode + Arabic variants, and drop leading Arabic `ال` on 4+ char words. */
export function normalizeComparableText(s: string): string {
  const base = normalizeUnicodeText(stripHtml(s))
  if (!base) return ''
  return base
    .split(/\s+/)
    .map((tok) => (ARABIC_SCRIPT_RE.test(tok) ? tok.replace(LEADING_ARABIC_AL_RE, '') : tok))
    .join(' ')
}

/** Normalization for predatory journal / publisher matching: also drops a leading "the". */
export function normalizePredatoryPhrase(s: string): string {
  return normalizeText(s.replace(/^\s*the\s+/i, ''))
}

function countChar(s: string, ch: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) if (s[i] === ch) n += 1
  return n
}

/** Strip only unbalanced trailing `)` / `]` and trailing sentence punctuation so balanced DOI parens survive. */
export function trimBalancedTrailingPunctuation(raw: string): string {
  let s = raw.trim()
  while (s.length > 0) {
    const last = s[s.length - 1]
    if (last === '.' || last === ',' || last === ';' || last === ':' || last === '>' || last === '"' || last === "'") {
      s = s.slice(0, -1)
      continue
    }
    if (last === ')' && countChar(s, ')') > countChar(s, '(')) {
      s = s.slice(0, -1)
      continue
    }
    if (last === ']' && countChar(s, ']') > countChar(s, '[')) {
      s = s.slice(0, -1)
      continue
    }
    break
  }
  return s
}

/** Strip URL/doi: prefix and trailing unbalanced punctuation from a DOI string while preserving balanced parens. */
export function cleanDoi(raw: string): string {
  const stripped = raw
    .trim()
    .replace(/^[(\[<"']+/, '')
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^(?:urn:)?doi:\s*/i, '')
    .split(/[?#]/)[0]!
  return trimBalancedTrailingPunctuation(stripped).replace(/\/$/, '')
}

function comparableTokens(v: string | undefined): Set<string> {
  const norm = normalizeComparableText(v ?? '')
  if (!norm) return new Set()
  const all = norm.split(/\s+/).filter(Boolean)
  const filtered = all.filter((w) => (ARABIC_SCRIPT_RE.test(w) ? w.length >= 2 : w.length > 2))
  return new Set(filtered.length > 0 ? filtered : all)
}

/** Token-level Dice similarity (Unicode + Arabic aware, strips HTML & punctuation). */
export function diceSimilarity(a: string | undefined, b: string | undefined): number {
  const left = comparableTokens(a)
  const right = comparableTokens(b)
  if (left.size === 0 || right.size === 0) return 0
  let overlap = 0
  for (const w of left) if (right.has(w)) overlap += 1
  return (2 * overlap) / (left.size + right.size)
}

/**
 * Unicode/Arabic-safe hybrid title similarity (token-Dice + normalized Levenshtein).
 * Always returns 0 when either normalized title is empty (never false 1.0 on stripped scripts).
 */
export function hybridTitleSimilarity(a: string | undefined, b: string | undefined): number {
  const na = normalizeComparableText(a ?? '')
  const nb = normalizeComparableText(b ?? '')
  if (!na || !nb) return 0
  if (na === nb) return 1
  const dice = diceSimilarity(na, nb)
  const lev = normalizedLevenshtein(na, nb)
  return Math.max(dice, lev)
}

export function slugId(prefix: string, raw: string): string {
  return `${prefix}-${raw.replace(/[^a-zA-Z0-9]/g, '-')}`
}

export function issuedYear(item: { issued?: { 'date-parts'?: (number | string)[][] } }): number | undefined {
  const y = item.issued?.['date-parts']?.[0]?.[0]
  return typeof y === 'number' ? y : undefined
}

export function normalizedLevenshtein(a: string, b: string): number {
  if (a === b) return 1
  const maxLen = Math.max(a.length, b.length)
  if (maxLen === 0) return 1

  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const curr = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost)
    }
    prev = curr
  }
  return 1 - prev[b.length]! / maxLen
}

/** Map Arabic-Indic / Eastern Arabic-Indic digits to ASCII (1:1, offsets preserved). */
export function foldArabicIndicDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (ch) => {
    const code = ch.charCodeAt(0)
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660)
  })
}

export function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
