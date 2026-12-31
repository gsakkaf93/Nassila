import type { CslItem, CslName } from '../types'
import { cleanDoi, diceSimilarity, foldArabicIndicDigits } from '../shared/text'
import type { CrossrefRelationEntry } from './retraction'

export type PreprintServer =
  | 'bioRxiv'
  | 'medRxiv'
  | 'bioRxiv/medRxiv'
  | 'arXiv'
  | 'Research Square'
  | 'SSRN'
  | 'PsyArXiv'
  | 'OSF Preprints'
  | 'ChemRxiv'
  | 'other'

export type PreprintMatchBasis =
  | 'doi-prefix'
  | 'url-host'
  | 'crossref-type'
  | 'openalex-type'
  | 'csl-genre'
  | 'container-title'

export interface CrossrefPreprintMetadata {
  DOI?: string
  type?: string
  subtype?: string
  institution?: { name?: string }[]
  publisher?: string
  'container-title'?: string[]
  relation?: Record<string, CrossrefRelationEntry[] | undefined>
}

export interface OpenAlexLocation {
  doi?: string | null
  is_published?: boolean | null
  version?: string | null
  landing_page_url?: string | null
  pdf_url?: string | null
  source?: {
    display_name?: string | null
    type?: string | null
    host_organization_name?: string | null
  } | null
}

export interface OpenAlexPreprintMetadata {
  doi?: string | null
  type?: string | null
  primary_location?: OpenAlexLocation | null
  best_oa_location?: OpenAlexLocation | null
  locations?: OpenAlexLocation[] | null
}

export interface PreprintDetection {
  isPreprint: boolean
  server?: PreprintServer
  matchedBy: PreprintMatchBasis[]
  candidatePublishedDois: string[]
  candidatePublishedUrls: string[]
}

export interface PreprintValidationDetail {
  titleSimilarity: number
  authorOverlap: number
  sharedAuthors: number
  totalComparedAuthors: number
  doiDiffers: boolean
  publishedIsPreprint: boolean
  passed: boolean
  reasons: string[]
}

export interface PreprintUpgradeSuggestion {
  kind: 'preprint-upgrade'
  citationId: string
  preprintServer?: PreprintServer
  preprintDoi?: string
  publishedDoi?: string
  publishedUrl?: string
  publishedItem?: CslItem
  confidence: number
  requiresConfirmation: true
  validation: PreprintValidationDetail
  summary: string
}

const CSHL_JOURNAL_SUFFIX_RE =
  /^10\.1101\/(?:gr|gad|cshperspect|cshprotocols|cshsymp|rnajournal|lm|pdb)\./i

const PREPRINT_CONTAINER_PATTERNS: Array<{ pattern: RegExp; server: PreprintServer }> = [
  { pattern: /\bbiorxiv\b/i, server: 'bioRxiv' },
  { pattern: /\bmedrxiv\b/i, server: 'medRxiv' },
  { pattern: /\barxiv\b/i, server: 'arXiv' },
  { pattern: /\bresearch\s+square\b/i, server: 'Research Square' },
  { pattern: /\bssrn\b/i, server: 'SSRN' },
  { pattern: /\bpsyarxiv\b/i, server: 'PsyArXiv' },
  { pattern: /\bosf\s+preprints?\b/i, server: 'OSF Preprints' },
  { pattern: /\bchemrxiv\b/i, server: 'ChemRxiv' }
]

const PREPRINT_HOST_PATTERNS: Array<{ pattern: RegExp; server: PreprintServer }> = [
  { pattern: /(?:^|\.)biorxiv\.org$/i, server: 'bioRxiv' },
  { pattern: /(?:^|\.)medrxiv\.org$/i, server: 'medRxiv' },
  { pattern: /(?:^|\.)arxiv\.org$/i, server: 'arXiv' },
  { pattern: /(?:^|\.)researchsquare\.com$/i, server: 'Research Square' },
  { pattern: /(?:^|\.)ssrn\.com$/i, server: 'SSRN' },
  { pattern: /(?:^|\.)psyarxiv\.com$/i, server: 'PsyArXiv' },
  { pattern: /(?:^|\.)chemrxiv\.org$/i, server: 'ChemRxiv' }
]

function inferServerFromText(text?: string | null): PreprintServer | undefined {
  if (!text) return undefined
  for (const { pattern, server } of PREPRINT_CONTAINER_PATTERNS) {
    if (pattern.test(text)) return server
  }
  return undefined
}

function serverFromUrl(rawUrl?: string | null): PreprintServer | undefined {
  if (!rawUrl?.trim()) return undefined
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return undefined
  }
  const host = parsed.hostname.toLowerCase()
  const path = parsed.pathname.toLowerCase()

  if ((host === 'osf.io' || host.endsWith('.osf.io')) && path.includes('/preprints')) {
    if (path.includes('/psyarxiv')) return 'PsyArXiv'
    return 'OSF Preprints'
  }
  for (const { pattern, server } of PREPRINT_HOST_PATTERNS) {
    if (pattern.test(host)) return server
  }
  return undefined
}

function serverFromDoi(
  rawDoi?: string | null,
  contextHint?: string
): PreprintServer | undefined {
  if (!rawDoi?.trim()) return undefined
  const doi = cleanDoi(rawDoi).toLowerCase()
  if (!doi) return undefined

  if (doi.startsWith('10.1101/')) {
    if (CSHL_JOURNAL_SUFFIX_RE.test(doi)) return undefined
    const hinted = inferServerFromText(contextHint)
    if (hinted === 'bioRxiv' || hinted === 'medRxiv') return hinted
    return 'bioRxiv/medRxiv'
  }
  if (doi.startsWith('10.48550/arxiv.')) return 'arXiv'
  if (doi.startsWith('10.21203/')) return 'Research Square'
  if (doi.startsWith('10.2139/ssrn.')) return 'SSRN'
  if (doi.startsWith('10.31234/')) return 'PsyArXiv'
  if (doi.startsWith('10.31219/')) return 'OSF Preprints'
  if (doi.startsWith('10.26434/')) return 'ChemRxiv'
  return undefined
}

function isPreprintLikeLocation(loc: OpenAlexLocation): boolean {
  const srcType = loc.source?.type?.toLowerCase().trim()
  if (srcType === 'repository') return true
  if (loc.doi && serverFromDoi(loc.doi, loc.source?.display_name ?? undefined)) return true
  if (loc.landing_page_url && serverFromUrl(loc.landing_page_url)) return true
  if (loc.source?.display_name && inferServerFromText(loc.source.display_name)) return true
  return false
}

export function extractPublishedVersionLinks(input: {
  crossref?: CrossrefPreprintMetadata | null
  openalex?: OpenAlexPreprintMetadata | null
  ownDoi?: string | null
}): { dois: string[]; urls: string[] } {
  const ownDoiNorm = input.ownDoi ? cleanDoi(input.ownDoi).toLowerCase() : ''
  const dois = new Set<string>()
  const urls = new Set<string>()

  const addDoi = (raw?: string | null): void => {
    if (!raw) return
    const cleaned = cleanDoi(raw)
    if (!cleaned || !/^10\.\d{4,}\//i.test(cleaned)) return
    const lower = cleaned.toLowerCase()
    if (ownDoiNorm && lower === ownDoiNorm) return
    if (serverFromDoi(cleaned)) return
    dois.add(cleaned)
  }

  const addUrl = (raw?: string | null): void => {
    if (!raw?.trim()) return
    const trimmed = raw.trim()
    if (serverFromUrl(trimmed)) return
    urls.add(trimmed)
  }

  const crRelation = input.crossref?.relation
  if (crRelation) {
    for (const [key, entries] of Object.entries(crRelation)) {
      if (!entries || entries.length === 0) continue
      const normKey = key.toLowerCase().trim().replace(/_/g, '-')
      if (normKey !== 'is-preprint-of') continue
      for (const entry of entries) {
        const id = entry.id?.trim()
        if (!id) continue
        const idType = entry['id-type']?.toLowerCase().trim()
        if (idType === 'doi' || /^10\.\d{4,}\//i.test(cleanDoi(id))) {
          addDoi(id)
        } else if (idType === 'uri' && /^https?:\/\//i.test(id)) {
          addUrl(id)
        }
      }
    }
  }

  const oa = input.openalex
  if (oa) {
    const locations: OpenAlexLocation[] = []
    if (oa.primary_location) locations.push(oa.primary_location)
    if (oa.best_oa_location) locations.push(oa.best_oa_location)
    if (oa.locations) locations.push(...oa.locations)

    for (const loc of locations) {
      if (isPreprintLikeLocation(loc)) continue
      const srcType = loc.source?.type?.toLowerCase().trim()
      const isPublishedVersion =
        loc.version === 'publishedVersion' ||
        loc.is_published === true ||
        srcType === 'journal'
      if (!isPublishedVersion) continue
      if (loc.doi) addDoi(loc.doi)
      if (loc.landing_page_url) addUrl(loc.landing_page_url)
    }
  }

  return {
    dois: [...dois],
    urls: [...urls]
  }
}

export function detectPreprint(
  item: Pick<CslItem, 'DOI' | 'URL' | 'container-title' | 'publisher' | 'genre' | 'type'>,
  metadata?: {
    crossref?: CrossrefPreprintMetadata | null
    openalex?: OpenAlexPreprintMetadata | null
  }
): PreprintDetection {
  const matchedBy = new Set<PreprintMatchBasis>()
  let server: PreprintServer | undefined

  const contextHint = [
    item['container-title'],
    item.publisher,
    item.URL,
    metadata?.crossref?.['container-title']?.[0],
    metadata?.crossref?.publisher,
    metadata?.crossref?.institution?.[0]?.name
  ]
    .filter(Boolean)
    .join(' ')

  const doiCandidate = item.DOI ?? metadata?.crossref?.DOI ?? metadata?.openalex?.doi ?? undefined
  const doiServer = serverFromDoi(doiCandidate, contextHint)
  if (doiServer) {
    matchedBy.add('doi-prefix')
    server = doiServer
  }

  const urlServer = serverFromUrl(item.URL)
  if (urlServer) {
    matchedBy.add('url-host')
    if (!server || server === 'bioRxiv/medRxiv') {
      server = urlServer
    }
  }

  const crType = metadata?.crossref?.type?.toLowerCase().trim()
  if (crType === 'posted-content') {
    matchedBy.add('crossref-type')
    if (!server) {
      server = inferServerFromText(contextHint) ?? 'other'
    }
  }

  const oaType = metadata?.openalex?.type?.toLowerCase().trim()
  if (oaType === 'preprint' || oaType === 'posted-content') {
    matchedBy.add('openalex-type')
    if (!server) {
      server = inferServerFromText(contextHint) ?? 'other'
    }
  }

  const genreNorm = item.genre?.toLowerCase().trim()
  if (genreNorm === 'preprint') {
    matchedBy.add('csl-genre')
    if (!server) {
      server = inferServerFromText(contextHint) ?? 'other'
    }
  }

  const containerServer = inferServerFromText(item['container-title'])
  if (containerServer && (item.type === 'article' || item.type === 'document' || matchedBy.size > 0)) {
    matchedBy.add('container-title')
    if (!server || server === 'bioRxiv/medRxiv') {
      server = containerServer
    }
  }

  const isPreprint = matchedBy.size > 0
  const links = extractPublishedVersionLinks({
    crossref: metadata?.crossref,
    openalex: metadata?.openalex,
    ownDoi: doiCandidate
  })

  return {
    isPreprint,
    ...(isPreprint ? { server: server ?? 'other' } : {}),
    matchedBy: [...matchedBy],
    candidatePublishedDois: links.dois,
    candidatePublishedUrls: links.urls
  }
}

function normalizeFamilyToken(raw: string): string {
  let s = foldArabicIndicDigits(raw)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/[^\p{Script=Arabic}a-z0-9\s-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  s = s.replace(/^(?:al|el|ul)[-\s]+/i, '').replace(/^\u0627\u0644(?=\S{2,})/, '')
  return s.replace(/[-\s]+/g, ' ').trim()
}

function authorFamilySet(authors?: CslName[]): Set<string> {
  const out = new Set<string>()
  for (const a of authors ?? []) {
    if (a.family?.trim()) {
      const key = normalizeFamilyToken(a.family)
      if (key) out.add(key)
      continue
    }
    if (a.literal?.trim()) {
      const tokens = a.literal.trim().split(/\s+/)
      const last = tokens[tokens.length - 1]
      if (last) {
        const key = normalizeFamilyToken(last)
        if (key) out.add(key)
      }
    }
  }
  return out
}

const MIN_TITLE_SIMILARITY = 0.7
const MIN_TITLE_SIMILARITY_NO_AUTHORS = 0.85
const MIN_AUTHOR_OVERLAP = 0.5

export function validatePublishedCandidate(
  preprintItem: CslItem,
  candidate: CslItem
): PreprintValidationDetail {
  const reasons: string[] = []
  const titleSimilarity =
    preprintItem.title?.trim() && candidate.title?.trim()
      ? Math.round(diceSimilarity(preprintItem.title, candidate.title) * 1000) / 1000
      : 0

  const preAuthors = authorFamilySet(preprintItem.author)
  const candAuthors = authorFamilySet(candidate.author)
  const totalComparedAuthors = Math.min(preAuthors.size, candAuthors.size)

  let sharedAuthors = 0
  for (const key of preAuthors) {
    if (candAuthors.has(key)) sharedAuthors += 1
  }
  const authorOverlap =
    totalComparedAuthors > 0
      ? Math.round((sharedAuthors / totalComparedAuthors) * 1000) / 1000
      : 0

  const preDoi = preprintItem.DOI ? cleanDoi(preprintItem.DOI).toLowerCase() : ''
  const candDoi = candidate.DOI ? cleanDoi(candidate.DOI).toLowerCase() : ''
  const doiDiffers = Boolean(candDoi) && candDoi !== preDoi

  const publishedIsPreprint = detectPreprint(candidate).isPreprint

  if (publishedIsPreprint) {
    reasons.push('Candidate record is itself a preprint.')
  }
  if (!doiDiffers) {
    reasons.push('Candidate does not carry a distinct published DOI.')
  }

  const hasAuthorComparison = totalComparedAuthors > 0
  const requiredTitleSim = hasAuthorComparison
    ? MIN_TITLE_SIMILARITY
    : MIN_TITLE_SIMILARITY_NO_AUTHORS

  if (titleSimilarity < requiredTitleSim) {
    reasons.push(
      `Title similarity (${titleSimilarity.toFixed(2)}) is below threshold (${requiredTitleSim.toFixed(2)}).`
    )
  }
  if (hasAuthorComparison && authorOverlap < MIN_AUTHOR_OVERLAP) {
    reasons.push(
      `Author overlap (${authorOverlap.toFixed(2)}) is below threshold (${MIN_AUTHOR_OVERLAP.toFixed(2)}).`
    )
  }

  const passed =
    !publishedIsPreprint &&
    doiDiffers &&
    titleSimilarity >= requiredTitleSim &&
    (!hasAuthorComparison || authorOverlap >= MIN_AUTHOR_OVERLAP)

  if (passed) {
    reasons.push('Title and author checks passed; confirm before replacing the preprint reference.')
  }

  return {
    titleSimilarity,
    authorOverlap,
    sharedAuthors,
    totalComparedAuthors,
    doiDiffers,
    publishedIsPreprint,
    passed,
    reasons
  }
}

export function buildPreprintUpgradeSuggestion(
  preprintItem: CslItem,
  candidate: CslItem,
  detection?: PreprintDetection
): PreprintUpgradeSuggestion | null {
  const det = detection ?? detectPreprint(preprintItem)
  if (!det.isPreprint) return null

  const validation = validatePublishedCandidate(preprintItem, candidate)
  if (!validation.passed) return null

  const confidenceRaw =
    validation.totalComparedAuthors > 0
      ? validation.titleSimilarity * 0.65 + validation.authorOverlap * 0.35
      : validation.titleSimilarity * 0.85
  const confidence = Math.round(Math.min(1, Math.max(0, confidenceRaw)) * 1000) / 1000

  const preprintDoi = preprintItem.DOI ? cleanDoi(preprintItem.DOI) || undefined : undefined
  const publishedDoi = candidate.DOI ? cleanDoi(candidate.DOI) || undefined : undefined
  const container = candidate['container-title']?.trim()
  const serverLabel = det.server ?? 'Preprint'
  const summary = container
    ? `Published version found in ${container} for ${serverLabel} preprint (${Math.round(confidence * 100)}% match). Review before applying.`
    : `Published version found for ${serverLabel} preprint (${Math.round(confidence * 100)}% match). Review before applying.`

  return {
    kind: 'preprint-upgrade',
    citationId: preprintItem.id,
    preprintServer: det.server,
    ...(preprintDoi ? { preprintDoi } : {}),
    ...(publishedDoi ? { publishedDoi } : {}),
    ...(candidate.URL ? { publishedUrl: candidate.URL } : {}),
    publishedItem: candidate,
    confidence,
    requiresConfirmation: true,
    validation,
    summary
  }
}
