import type { CslItem, CslName } from '../types'
import { foldArabicIndicDigits, normalizeUnicodeText } from '../shared/text'

export type DisciplineProfile = 'general' | 'stem_clinical' | 'humanities_legal'

export type MetricAdvisorySeverity = 'info' | 'warning'

export interface CitationMetricAdvisory {
  code: string
  severity: MetricAdvisorySeverity
  message: string
}

export interface AgeBucket {
  count: number
  pct: number
}

export interface CitationAgeOptions {
  referenceYear?: number
  profile?: DisciplineProfile
}

export interface CitationAgeReport {
  profile: DisciplineProfile
  referenceYear: number
  total: number
  datedCount: number
  undatedCount: number
  hijriCount: number
  medianAge: number | null
  within5Years: AgeBucket
  within10Years: AgeBucket
  olderThan10Years: AgeBucket
  oldestYear: number | null
  newestYear: number | null
  advisories: CitationMetricAdvisory[]
}

export type SelfCitationLevel = 'normal' | 'elevated' | 'high' | 'info'

export type AuthorMatchKind = 'exact' | 'possible'

export interface SelfCitationMatch {
  citationId: string
  matchKind: AuthorMatchKind
  matchedAuthor: string
  manuscriptAuthor: string
}

export interface ConcentrationEntry {
  key: string
  displayName: string
  count: number
  sharePct: number | null
}

export interface SelfCitationOptions {
  manuscriptAuthors?: string[]
}

export interface SelfCitationAndConcentrationReport {
  total: number
  smallBibliography: boolean
  manuscriptAuthorsConfigured: boolean
  exactCount: number
  possibleCount: number
  totalCount: number
  exactPct: number | null
  level: SelfCitationLevel
  severity: MetricAdvisorySeverity
  matches: SelfCitationMatch[]
  topAuthors: ConcentrationEntry[]
  topAuthor: ConcentrationEntry | null
  totalJournalRefs: number
  topJournals: ConcentrationEntry[]
  topJournal: ConcentrationEntry | null
  advisories: CitationMetricAdvisory[]
}

const HIJRI_MARKER_RE = /(?:^|[\s\d])(?:ah|hijri)\b|هـ|هجري/i
const ARABIC_DIACRITICS_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u0640]/g
const ALEF_VARIANTS_RE = /[\u0622\u0623\u0625\u0671]/g
const LEADING_LATIN_PREFIX_RE = /^(?:al|el|ul)[-\s]+/i
const LEADING_ARABIC_AL_RE = /^\u0627\u0644(?=\S{2,})/
const LEADING_ARTICLE_THE_RE = /^\s*the\s+/i

const SMALL_BIB_THRESHOLD = 10
const MIN_JOURNAL_REFS_FOR_CONCENTRATION = 15
const MIN_TOP_JOURNAL_COUNT = 5
const MAX_TOP_ENTRIES = 5

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function pctOf(count: number, denom: number): number {
  if (denom <= 0) return 0
  return round1((count / denom) * 100)
}

function computeMedian(sortedAsc: number[]): number | null {
  const n = sortedAsc.length
  if (n === 0) return null
  const mid = Math.floor(n / 2)
  if (n % 2 === 1) return sortedAsc[mid]!
  return round1((sortedAsc[mid - 1]! + sortedAsc[mid]!) / 2)
}

interface ParsedItemYear {
  kind: 'gregorian' | 'hijri' | 'undated'
  year?: number
}

function extractFirstYearNumber(raw?: string): number | null {
  if (!raw) return null
  const folded = foldArabicIndicDigits(raw)
  const match = folded.match(/\b(\d{3,4})\b/)
  if (!match?.[1]) return null
  const parsed = Number.parseInt(match[1], 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function classifyItemYear(item: CslItem, referenceYear: number): ParsedItemYear {
  const issued = item.issued
  if (!issued) return { kind: 'undated' }

  const rawText = [issued.raw, issued.literal].filter(Boolean).join(' ').trim()
  const hasHijriMarker = Boolean(rawText && HIJRI_MARKER_RE.test(rawText))

  const partYear = issued['date-parts']?.[0]?.[0]
  const numericYear =
    typeof partYear === 'number' && Number.isFinite(partYear) && partYear > 0
      ? Math.trunc(partYear)
      : extractFirstYearNumber(rawText)

  if (hasHijriMarker) {
    return numericYear !== null ? { kind: 'hijri', year: numericYear } : { kind: 'hijri' }
  }

  if (numericYear === null) {
    return { kind: 'undated' }
  }

  if (numericYear < 1500) {
    return { kind: 'hijri', year: numericYear }
  }

  // Allow referenceYear + 1 for forthcoming / online-first issues; discard wild typos.
  if (numericYear > referenceYear + 1) {
    return { kind: 'undated' }
  }

  return { kind: 'gregorian', year: numericYear }
}

export function computeCitationAge(
  items: CslItem[],
  options: CitationAgeOptions = {}
): CitationAgeReport {
  const profile: DisciplineProfile = options.profile ?? 'general'
  const referenceYear = options.referenceYear ?? new Date().getFullYear()

  let datedCount = 0
  let undatedCount = 0
  let hijriCount = 0
  let within5Count = 0
  let within10Count = 0
  let older10Count = 0
  let oldestYear: number | null = null
  let newestYear: number | null = null
  const ages: number[] = []

  for (const item of items) {
    const parsed = classifyItemYear(item, referenceYear)
    if (parsed.kind === 'hijri') {
      hijriCount += 1
      continue
    }
    if (parsed.kind === 'undated' || parsed.year === undefined) {
      undatedCount += 1
      continue
    }

    datedCount += 1
    const year = parsed.year
    const age = Math.max(0, referenceYear - year)
    ages.push(age)

    if (age <= 5) within5Count += 1
    if (age <= 10) within10Count += 1
    else older10Count += 1

    if (oldestYear === null || year < oldestYear) oldestYear = year
    if (newestYear === null || year > newestYear) newestYear = year
  }

  ages.sort((a, b) => a - b)

  const within5Years: AgeBucket = { count: within5Count, pct: pctOf(within5Count, datedCount) }
  const within10Years: AgeBucket = { count: within10Count, pct: pctOf(within10Count, datedCount) }
  const olderThan10Years: AgeBucket = { count: older10Count, pct: pctOf(older10Count, datedCount) }

  const advisories: CitationMetricAdvisory[] = []

  if (datedCount >= SMALL_BIB_THRESHOLD) {
    if (profile === 'general' && olderThan10Years.pct > 50) {
      advisories.push({
        code: 'age-general-older-10y',
        severity: 'info',
        message: `${olderThan10Years.pct}% of dated references are older than 10 years (general profile threshold: >50%).`
      })
    } else if (profile === 'stem_clinical') {
      if (within5Years.pct < 35) {
        advisories.push({
          code: 'age-stem-low-recent',
          severity: 'warning',
          message: `Only ${within5Years.pct}% of dated references are within 5 years (STEM/Clinical profile expects ≥35%).`
        })
      }
      if (olderThan10Years.pct > 35) {
        advisories.push({
          code: 'age-stem-high-older-10y',
          severity: 'warning',
          message: `${olderThan10Years.pct}% of dated references are older than 10 years (STEM/Clinical profile threshold: >35%).`
        })
      }
    }
    // humanities_legal: purely informational, zero age advisories.
  }

  return {
    profile,
    referenceYear,
    total: items.length,
    datedCount,
    undatedCount,
    hijriCount,
    medianAge: computeMedian(ages),
    within5Years,
    within10Years,
    olderThan10Years,
    oldestYear,
    newestYear,
    advisories
  }
}

interface ParsedAuthorIdentity {
  displayName: string
  familyKey: string
  givenInitial: string | null
}

function normalizeNameSegment(raw: string): string {
  return foldArabicIndicDigits(raw)
    .toLowerCase()
    .normalize('NFKD')
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(/\p{Diacritic}/gu, '')
    .replace(ALEF_VARIANTS_RE, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/[^\p{Script=Arabic}a-z0-9\s-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeFamilyKey(rawFamily: string): string {
  let s = normalizeNameSegment(rawFamily)
  if (!s) return ''
  // Normalize Latin Al-/El-/Ul- and Arabic definite article ال
  s = s.replace(LEADING_LATIN_PREFIX_RE, '')
  s = s.replace(LEADING_ARABIC_AL_RE, '')
  // Also handle hyphenated internal Arabic prefix artifacts like "al ghamdi"
  s = s.replace(/[-\s]+/g, ' ').trim()
  return s
}

function extractGivenInitial(rawGiven?: string): string | null {
  if (!rawGiven) return null
  const normalized = normalizeNameSegment(rawGiven)
  if (!normalized) return null
  // Ignore leading Arabic definite article on a given token only if it leaves letters? No, given names rarely start with Al- as initial.
  const firstChar = normalized.replace(/^[-\s]+/, '')[0]
  return firstChar ?? null
}

function parseAuthorString(raw: string): ParsedAuthorIdentity | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  if (trimmed.includes(',')) {
    const [rawFamily, rawGiven] = trimmed.split(',', 2)
    const familyKey = normalizeFamilyKey(rawFamily ?? '')
    if (!familyKey) return null
    return {
      displayName: trimmed,
      familyKey,
      givenInitial: extractGivenInitial(rawGiven)
    }
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return null

  if (tokens.length === 1) {
    const familyKey = normalizeFamilyKey(tokens[0]!)
    if (!familyKey) return null
    return { displayName: trimmed, familyKey, givenInitial: null }
  }

  // Handle two-token Arabic/transliterated surname prefixes like "Khalid Al Ghamdi"
  let familyRaw = tokens[tokens.length - 1]!
  let givenEndIndex = tokens.length - 1
  if (tokens.length >= 3) {
    const prevNorm = normalizeNameSegment(tokens[tokens.length - 2]!)
    if (prevNorm === 'al' || prevNorm === 'el' || prevNorm === 'ul') {
      familyRaw = `${tokens[tokens.length - 2]!} ${familyRaw}`
      givenEndIndex = tokens.length - 2
    }
  }

  const familyKey = normalizeFamilyKey(familyRaw)
  if (!familyKey) return null
  const givenPart = tokens.slice(0, givenEndIndex).join(' ')
  return {
    displayName: trimmed,
    familyKey,
    givenInitial: extractGivenInitial(givenPart)
  }
}

function parseCslAuthor(author: CslName): ParsedAuthorIdentity | null {
  if (author.family?.trim()) {
    const familyKey = normalizeFamilyKey(author.family)
    if (!familyKey) return null
    const given = author.given?.trim() ?? ''
    const displayName = given ? `${given} ${author.family.trim()}` : author.family.trim()
    return {
      displayName,
      familyKey,
      givenInitial: extractGivenInitial(given)
    }
  }
  if (author.literal?.trim()) {
    return parseAuthorString(author.literal)
  }
  return null
}

function matchAuthorIdentity(
  cited: ParsedAuthorIdentity,
  manuscript: ParsedAuthorIdentity
): AuthorMatchKind | null {
  if (cited.familyKey !== manuscript.familyKey) return null

  if (cited.givenInitial && manuscript.givenInitial) {
    // Never match different initials (e.g. J. Smith vs R. Smith).
    return cited.givenInitial === manuscript.givenInitial ? 'exact' : null
  }

  return 'possible'
}

function formatAuthorKey(id: ParsedAuthorIdentity): string {
  return id.givenInitial ? `${id.familyKey}|${id.givenInitial}` : `${id.familyKey}|`
}

function normalizeJournalKey(raw: string): string {
  return normalizeUnicodeText(raw.replace(LEADING_ARTICLE_THE_RE, ''))
}

export function computeSelfCitationAndConcentration(
  items: CslItem[],
  options: SelfCitationOptions = {}
): SelfCitationAndConcentrationReport {
  const total = items.length
  const smallBibliography = total < SMALL_BIB_THRESHOLD

  const parsedManuscriptAuthors = (options.manuscriptAuthors ?? [])
    .map(parseAuthorString)
    .filter((a): a is ParsedAuthorIdentity => a !== null)
  const manuscriptAuthorsConfigured = parsedManuscriptAuthors.length > 0

  let exactCount = 0
  let possibleCount = 0
  const matches: SelfCitationMatch[] = []

  const authorBuckets = new Map<string, { displayName: string; count: number }>()
  const journalBuckets = new Map<string, { displayName: string; count: number }>()
  let totalJournalRefs = 0

  for (const item of items) {
    const citedAuthors = (item.author ?? [])
      .map(parseCslAuthor)
      .filter((a): a is ParsedAuthorIdentity => a !== null)

    // 1. Self-citation matching (at most once per item, exact wins over possible).
    if (manuscriptAuthorsConfigured && citedAuthors.length > 0) {
      let bestMatch: {
        kind: AuthorMatchKind
        citedName: string
        msName: string
      } | null = null

      for (const cited of citedAuthors) {
        for (const ms of parsedManuscriptAuthors) {
          const kind = matchAuthorIdentity(cited, ms)
          if (!kind) continue
          if (kind === 'exact') {
            bestMatch = { kind: 'exact', citedName: cited.displayName, msName: ms.displayName }
            break
          }
          if (!bestMatch) {
            bestMatch = { kind: 'possible', citedName: cited.displayName, msName: ms.displayName }
          }
        }
        if (bestMatch?.kind === 'exact') break
      }

      if (bestMatch) {
        if (bestMatch.kind === 'exact') exactCount += 1
        else possibleCount += 1
        matches.push({
          citationId: item.id,
          matchKind: bestMatch.kind,
          matchedAuthor: bestMatch.citedName,
          manuscriptAuthor: bestMatch.msName
        })
      }
    }

    // 2. Top-author concentration (deduplicate author keys within a single citation).
    const seenAuthorKeys = new Set<string>()
    for (const cited of citedAuthors) {
      const key = formatAuthorKey(cited)
      if (seenAuthorKeys.has(key)) continue
      seenAuthorKeys.add(key)
      const existing = authorBuckets.get(key)
      if (existing) {
        existing.count += 1
      } else {
        authorBuckets.set(key, { displayName: cited.displayName, count: 1 })
      }
    }

    // 3. Top-journal concentration.
    const container = item['container-title']?.trim()
    if (container) {
      const jKey = normalizeJournalKey(container)
      if (jKey) {
        totalJournalRefs += 1
        const existing = journalBuckets.get(jKey)
        if (existing) {
          existing.count += 1
        } else {
          journalBuckets.set(jKey, { displayName: container, count: 1 })
        }
      }
    }
  }

  const totalCount = exactCount + possibleCount
  const exactPct = smallBibliography || total === 0 ? null : pctOf(exactCount, total)

  const advisories: CitationMetricAdvisory[] = []

  let level: SelfCitationLevel = 'normal'
  let severity: MetricAdvisorySeverity = 'info'

  if (smallBibliography) {
    level = 'info'
    severity = 'info'
  } else if (manuscriptAuthorsConfigured && exactPct !== null) {
    if (exactPct > 25) {
      level = 'high'
      severity = 'warning'
      advisories.push({
        code: 'self-citation-high',
        severity: 'warning',
        message: `Self-citations account for ${exactPct}% (${exactCount}/${total}) of references (>25% review threshold).`
      })
    } else if (exactPct >= 15) {
      level = 'elevated'
      severity = 'info'
      advisories.push({
        code: 'self-citation-elevated',
        severity: 'info',
        message: `Self-citations account for ${exactPct}% (${exactCount}/${total}) of references (15–25% elevated band).`
      })
    }
  }

  const topAuthors: ConcentrationEntry[] = [...authorBuckets.entries()]
    .map(([key, bucket]) => ({
      key,
      displayName: bucket.displayName,
      count: bucket.count,
      sharePct: smallBibliography || total === 0 ? null : pctOf(bucket.count, total)
    }))
    .sort((a, b) => b.count - a.count || a.displayName.localeCompare(b.displayName))
    .slice(0, MAX_TOP_ENTRIES)

  const topJournals: ConcentrationEntry[] = [...journalBuckets.entries()]
    .map(([key, bucket]) => ({
      key,
      displayName: bucket.displayName,
      count: bucket.count,
      sharePct: totalJournalRefs < SMALL_BIB_THRESHOLD ? null : pctOf(bucket.count, totalJournalRefs)
    }))
    .sort((a, b) => b.count - a.count || a.displayName.localeCompare(b.displayName))
    .slice(0, MAX_TOP_ENTRIES)

  const topAuthor = topAuthors[0] ?? null
  const topJournal = topJournals[0] ?? null

  if (
    topJournal &&
    totalJournalRefs >= MIN_JOURNAL_REFS_FOR_CONCENTRATION &&
    topJournal.count >= MIN_TOP_JOURNAL_COUNT
  ) {
    const share = pctOf(topJournal.count, totalJournalRefs)
    if (share > 25) {
      advisories.push({
        code: 'journal-concentration-high',
        severity: 'warning',
        message: `${topJournal.displayName} accounts for ${share}% (${topJournal.count}/${totalJournalRefs}) of journal references.`
      })
    }
  }

  return {
    total,
    smallBibliography,
    manuscriptAuthorsConfigured,
    exactCount,
    possibleCount,
    totalCount,
    exactPct,
    level,
    severity,
    matches,
    topAuthors,
    topAuthor,
    totalJournalRefs,
    topJournals,
    topJournal,
    advisories
  }
}
