import type { CslItem, CslItemType, CslName } from '../types'
import { fetchJsonDetailed, type FetchDiagnostic } from '../network/http'
import { cleanDoi, slugId, stripHtml } from '../shared/text'
import type { OpenAlexLocation } from '../tasnif'

const OPENALEX_API = 'https://api.openalex.org'
const MAILTO = 'nassila-app@users.noreply.github.com'
const HEADERS = { 'User-Agent': `Nassila/3.2 (mailto:${MAILTO})`, Accept: 'application/json' }
const MAX_ABSTRACT_TOKENS = 5000
const SEARCH_CIRCUIT_BREAKER_MS = 10 * 60 * 1000

let searchBlockedUntil = 0
let consecutiveSearch429s = 0

export function resetOpenAlexCircuitBreaker(): void {
  searchBlockedUntil = 0
  consecutiveSearch429s = 0
}

export function isOpenAlexSearchBlocked(): boolean {
  return Date.now() < searchBlockedUntil
}

export interface OpenAlexWorkLocation extends OpenAlexLocation {
  is_oa?: boolean | null
  is_accepted?: boolean | null
  source?: {
    display_name?: string | null
    issn_l?: string | null
    host_organization_name?: string | null
    type?: string | null
  } | null
}

export interface OpenAlexWork {
  id: string
  doi?: string | null
  title?: string
  display_name?: string
  publication_year?: number
  type?: string | null
  is_retracted?: boolean | null
  is_pulled?: boolean | null
  authorships?: { author: { display_name?: string } }[]
  primary_location?: OpenAlexWorkLocation | null
  best_oa_location?: OpenAlexWorkLocation | null
  locations?: OpenAlexWorkLocation[] | null
  biblio?: { volume?: string; issue?: string; first_page?: string; last_page?: string }
  host_venue?: { publisher?: string }
  open_access?: { is_oa?: boolean; oa_status?: string | null; oa_url?: string | null }
  abstract_inverted_index?: Record<string, number[]>
  ids?: { doi?: string; pmid?: string; pmcid?: string }
}

export interface OpenAlexOaLocationsResult {
  pdfUrl?: string
  oaUrl?: string
  landingUrl?: string
  extraPdfUrls?: string[]
  pmcid?: string
}

const OPENALEX_TYPES: Record<string, CslItemType> = {
  'journal-article': 'article-journal',
  article: 'article-journal',
  'book-chapter': 'chapter',
  book: 'book',
  'proceedings-article': 'paper-conference',
  proceedings: 'paper-conference',
  dissertation: 'thesis',
  dataset: 'dataset',
  report: 'report',
  standard: 'standard',
  preprint: 'article',
  'posted-content': 'article',
  review: 'review',
  editorial: 'article-journal',
  letter: 'article-journal',
  'peer-review': 'review',
  paratext: 'document',
  grant: 'report',
  other: 'document'
}

/** OpenAlex uses `type:article` (not `journal-article` or `article-journal`). */
export function normalizeOpenAlexTypeFilter(type?: string): string | undefined {
  if (!type?.trim()) return undefined
  const lower = type.trim().toLowerCase()
  if (lower === 'article-journal' || lower === 'journal-article') return 'article'
  return lower
}

function mapAuthors(authorships?: OpenAlexWork['authorships']): CslName[] {
  return (authorships ?? []).map((a) => {
    const name = a.author.display_name ?? ''
    const parts = name.split(' ')
    return parts.length >= 2
      ? { family: parts[parts.length - 1], given: parts.slice(0, -1).join(' ') }
      : { literal: name }
  })
}

function reconstructAbstract(invertedIndex?: Record<string, number[]>): string | undefined {
  if (!invertedIndex) return undefined
  const words: [number, string][] = []
  for (const [word, positions] of Object.entries(invertedIndex)) {
    for (const pos of positions) {
      words.push([pos, word])
      if (words.length > MAX_ABSTRACT_TOKENS) return undefined
    }
  }
  if (words.length === 0) return undefined
  words.sort((a, b) => a[0] - b[0])
  return words.map(([, w]) => w).join(' ')
}

function extractPmcid(raw?: string | null): string | undefined {
  if (!raw?.trim()) return undefined
  const m = raw.match(/PMC(\d+)/i)
  return m?.[1] ? `PMC${m[1]}` : undefined
}

function handleSearchRateLimit(diagnostic: FetchDiagnostic): void {
  if (diagnostic.kind !== 'rate_limited') return
  consecutiveSearch429s += 1
  if (/insufficient\s+budget|\$0\s+remaining|api[_\s-]?key/i.test(diagnostic.message) || consecutiveSearch429s >= 2) {
    searchBlockedUntil = Date.now() + SEARCH_CIRCUIT_BREAKER_MS
  }
}

export async function searchOpenAlexDetailed(
  query: string,
  type?: string,
  rows = 5
): Promise<{ items: CslItem[]; works: OpenAlexWork[]; diagnostic?: FetchDiagnostic }> {
  if (isOpenAlexSearchBlocked()) {
    return {
      items: [],
      works: [],
      diagnostic: {
        url: `${OPENALEX_API}/works?search=...`,
        host: 'api.openalex.org',
        kind: 'rate_limited',
        status: 429,
        message: 'OpenAlex unkeyed search skipped (429 circuit breaker active)'
      }
    }
  }

  const normalizedType = normalizeOpenAlexTypeFilter(type)
  const buildUrl = (t?: string) => {
    const filter = t ? `&filter=type:${encodeURIComponent(t)}` : ''
    return `${OPENALEX_API}/works?search=${encodeURIComponent(query)}&per_page=${rows}${filter}&include_pulled=true&mailto=${MAILTO}`
  }

  const first = await fetchJsonDetailed<{ results: OpenAlexWork[] }>(buildUrl(normalizedType), { headers: HEADERS })
  if (!first.ok) {
    handleSearchRateLimit(first.error)
    return { items: [], works: [], diagnostic: first.error }
  }
  consecutiveSearch429s = 0

  let works = first.data?.results ?? []
  if (works.length === 0 && normalizedType && !isOpenAlexSearchBlocked()) {
    const retry = await fetchJsonDetailed<{ results: OpenAlexWork[] }>(buildUrl(undefined), { headers: HEADERS })
    if (retry.ok) {
      works = retry.data?.results ?? []
    } else {
      handleSearchRateLimit(retry.error)
    }
  }

  return { items: works.map(workToCsl), works }
}

export async function searchOpenAlex(query: string, type?: string, rows = 5): Promise<CslItem[]> {
  const res = await searchOpenAlexDetailed(query, type, rows)
  return res.items
}

export async function resolveOpenAlexDoiWithSignals(
  doi: string
): Promise<{ item: CslItem | null; openalexWork?: OpenAlexWork; diagnostic?: FetchDiagnostic }> {
  const cleaned = cleanDoi(doi)
  if (!cleaned) return { item: null }
  const res = await fetchJsonDetailed<OpenAlexWork>(
    `${OPENALEX_API}/works/doi:${encodeURIComponent(cleaned)}?include_pulled=true&mailto=${MAILTO}`,
    { headers: HEADERS }
  )
  if (!res.ok) return { item: null, diagnostic: res.error }
  return { item: workToCsl(res.data), openalexWork: res.data }
}

export async function resolveOpenAlexDoi(doi: string): Promise<CslItem | null> {
  const res = await resolveOpenAlexDoiWithSignals(doi)
  return res.item
}

/** Zero-config OpenAlex OA location lookup for Masdar Auto cited-PDF ingest (includes green-OA `locations[]` + `ids.pmcid`). */
export async function resolveOpenAlexOaLocations(doi: string): Promise<OpenAlexOaLocationsResult | null> {
  const cleaned = cleanDoi(doi)
  if (!cleaned) return null
  const res = await fetchJsonDetailed<OpenAlexWork>(
    `${OPENALEX_API}/works/doi:${encodeURIComponent(cleaned)}?select=open_access,best_oa_location,primary_location,locations,ids&include_pulled=true&mailto=${MAILTO}`,
    { headers: HEADERS }
  )
  if (!res.ok) return null
  const data = res.data

  const pdfUrl = data.best_oa_location?.pdf_url?.trim() || data.primary_location?.pdf_url?.trim() || undefined
  const oaUrl = data.open_access?.is_oa ? data.open_access.oa_url?.trim() || undefined : undefined
  const landingUrl =
    data.best_oa_location?.landing_page_url?.trim() ||
    (data.primary_location?.is_oa ? data.primary_location.landing_page_url?.trim() : undefined) ||
    undefined

  const seenPdfs = new Set<string>()
  if (pdfUrl) seenPdfs.add(pdfUrl.toLowerCase())
  const extraPdfUrls: string[] = []
  const locations = data.locations ?? []
  // Prefer repository (green OA) PDFs first, then any other OA PDF locations.
  const orderedLocations = [...locations].sort((a, b) => {
    const aRepo = a.source?.type?.toLowerCase() === 'repository' ? 1 : 0
    const bRepo = b.source?.type?.toLowerCase() === 'repository' ? 1 : 0
    return bRepo - aRepo
  })
  for (const loc of orderedLocations) {
    if (loc.is_oa === false) continue
    const candidate = loc.pdf_url?.trim()
    if (!candidate || seenPdfs.has(candidate.toLowerCase())) continue
    seenPdfs.add(candidate.toLowerCase())
    extraPdfUrls.push(candidate)
  }

  const pmcid = extractPmcid(data.ids?.pmcid)
  if (!pdfUrl && !oaUrl && !landingUrl && extraPdfUrls.length === 0 && !pmcid) return null
  return {
    ...(pdfUrl ? { pdfUrl } : {}),
    ...(oaUrl ? { oaUrl } : {}),
    ...(landingUrl ? { landingUrl } : {}),
    ...(extraPdfUrls.length > 0 ? { extraPdfUrls } : {}),
    ...(pmcid ? { pmcid } : {})
  }
}

export async function resolveOpenAlexPmidWithSignals(
  pmid: string
): Promise<{ item: CslItem | null; openalexWork?: OpenAlexWork; diagnostic?: FetchDiagnostic }> {
  const cleaned = pmid.replace(/\D/g, '')
  if (!/^\d+$/.test(cleaned)) return { item: null }
  const res = await fetchJsonDetailed<OpenAlexWork>(
    `${OPENALEX_API}/works/pmid:${encodeURIComponent(cleaned)}?include_pulled=true&mailto=${MAILTO}`,
    { headers: HEADERS }
  )
  if (!res.ok) return { item: null, diagnostic: res.error }
  return { item: workToCsl(res.data), openalexWork: res.data }
}

export async function resolveOpenAlexPmid(pmid: string): Promise<CslItem | null> {
  const res = await resolveOpenAlexPmidWithSignals(pmid)
  return res.item
}

function workToCsl(work: OpenAlexWork): CslItem {
  const doi = cleanDoi(work.doi ?? work.ids?.doi ?? '')
  const source = work.primary_location?.source
  const biblio = work.biblio
  const page = biblio?.first_page
    ? biblio.last_page
      ? `${biblio.first_page}-${biblio.last_page}`
      : biblio.first_page
    : undefined
  const rawTitle = work.title ?? work.display_name
  const title = rawTitle ? stripHtml(rawTitle) : undefined
  const pmcid = extractPmcid(work.ids?.pmcid)
  const isPreprint = work.type === 'preprint' || work.type === 'posted-content'

  return {
    id: work.id
      ? `openalex-${work.id.replace(/^https?:\/\/openalex\.org\//, '')}`
      : slugId('openalex', doi),
    type: OPENALEX_TYPES[work.type ?? ''] ?? 'article-journal',
    ...(isPreprint ? { genre: 'Preprint' } : {}),
    title,
    author: mapAuthors(work.authorships),
    DOI: doi || undefined,
    issued: work.publication_year ? { 'date-parts': [[work.publication_year]] } : undefined,
    abstract: reconstructAbstract(work.abstract_inverted_index),
    'container-title': source?.display_name ?? undefined,
    ISSN: source?.issn_l ?? undefined,
    URL: work.primary_location?.landing_page_url ?? work.open_access?.oa_url ?? undefined,
    publisher: work.host_venue?.publisher ?? source?.host_organization_name ?? undefined,
    volume: biblio?.volume,
    issue: biblio?.issue,
    page,
    PMID: work.ids?.pmid?.replace(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//, ''),
    ...(pmcid ? { PMCID: pmcid } : {}),
    _sourceFormat: 'doi',
    _parseConfidence: 0.9
  }
}
