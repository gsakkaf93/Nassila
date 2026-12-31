import type { CslItem, CslItemType, CslName } from '../types'
import { fetchJsonDetailed, type FetchDiagnostic } from '../network/http'
import { cleanDoi, slugId, stripHtml } from '../shared/text'
import type { CrossrefRelationEntry, CrossrefUpdateEntry } from '../tasnif'

const CROSSREF_API = 'https://api.crossref.org/works'
const CROSSREF_MAILTO = 'nassila-app@users.noreply.github.com'
const HEADERS = {
  'User-Agent': `Nassila/3.2 (mailto:${CROSSREF_MAILTO})`,
  Accept: 'application/json'
}

export interface CrossRefWork {
  DOI: string
  type: string
  subtype?: string
  title?: string[]
  author?: { given?: string; family?: string; name?: string }[]
  'container-title'?: string[]
  volume?: string
  issue?: string
  page?: string
  published?: { 'date-parts'?: number[][] }
  'published-print'?: { 'date-parts'?: number[][] }
  'published-online'?: { 'date-parts'?: number[][] }
  ISSN?: string[]
  ISBN?: string[]
  publisher?: string
  'publisher-location'?: string
  institution?: { name?: string }[]
  abstract?: string
  URL?: string
  'update-to'?: CrossrefUpdateEntry[]
  'updated-by'?: CrossrefUpdateEntry[]
  relation?: Record<string, CrossrefRelationEntry[] | undefined>
}

const CROSSREF_TYPES: Record<string, CslItemType> = {
  'journal-article': 'article-journal',
  'book-chapter': 'chapter',
  'proceedings-article': 'paper-conference',
  'posted-content': 'article',
  monograph: 'book',
  'edited-book': 'book',
  'reference-book': 'book',
  book: 'book',
  report: 'report',
  dataset: 'dataset',
  dissertation: 'thesis',
  standard: 'standard',
  'peer-review': 'review'
}

function mapAuthors(authors?: CrossRefWork['author']): CslName[] {
  return (authors ?? []).map((a) => (a.name ? { literal: a.name } : { family: a.family ?? '', given: a.given ?? '' }))
}

function cleanTitle(raw?: string): string | undefined {
  if (!raw?.trim()) return undefined
  const stripped = stripHtml(raw)
  return stripped || undefined
}

function workToCsl(work: CrossRefWork, idDoi: string, full: boolean): CslItem {
  const dateParts =
    work.published?.['date-parts'] ??
    work['published-print']?.['date-parts'] ??
    (full ? work['published-online']?.['date-parts'] : undefined)

  const doi = cleanDoi(work.DOI || idDoi)
  const isPreprint = work.type === 'posted-content' || work.subtype?.toLowerCase() === 'preprint'

  return {
    id: slugId('doi', doi || idDoi),
    type: (CROSSREF_TYPES[work.type] ?? 'article') as CslItem['type'],
    ...(isPreprint ? { genre: 'Preprint' } : {}),
    title: cleanTitle(work.title?.[0]),
    author: mapAuthors(work.author),
    'container-title': work['container-title']?.[0],
    volume: work.volume,
    issue: work.issue,
    page: work.page,
    DOI: doi || work.DOI,
    ...(work.publisher ? { publisher: work.publisher } : {}),
    ...(full
      ? {
          ISSN: work.ISSN?.[0],
          ISBN: work.ISBN?.[0],
          'publisher-place': work['publisher-location'],
          URL: work.URL,
          abstract: work.abstract ? stripHtml(work.abstract) : undefined
        }
      : {}),
    issued: dateParts ? { 'date-parts': dateParts } : undefined,
    _sourceFormat: 'doi',
    _parseConfidence: 1.0
  }
}

export async function resolveDoiWithSignals(
  doi: string
): Promise<{ item: CslItem | null; crossrefWork?: CrossRefWork; diagnostic?: FetchDiagnostic }> {
  const cleaned = cleanDoi(doi)
  if (!cleaned) return { item: null }
  const res = await fetchJsonDetailed<{ message: CrossRefWork }>(
    `${CROSSREF_API}/${encodeURIComponent(cleaned)}?mailto=${encodeURIComponent(CROSSREF_MAILTO)}`,
    { headers: HEADERS }
  )
  if (!res.ok) return { item: null, diagnostic: res.error }
  if (!res.data?.message) return { item: null }
  return {
    item: workToCsl(res.data.message, cleaned, true),
    crossrefWork: res.data.message
  }
}

export async function resolveDoi(doi: string): Promise<CslItem | null> {
  const res = await resolveDoiWithSignals(doi)
  return res.item
}

export async function searchCrossRefDetailed(
  query: string,
  rows = 5,
  options: { bibliographic?: boolean } = {}
): Promise<{ items: CslItem[]; works: CrossRefWork[]; diagnostic?: FetchDiagnostic }> {
  // `query.bibliographic` tolerates messy whole-reference strings better than generic `query`.
  const param = options.bibliographic ? 'query.bibliographic' : 'query'
  const res = await fetchJsonDetailed<{ message: { items: CrossRefWork[] } }>(
    `${CROSSREF_API}?${param}=${encodeURIComponent(query)}&rows=${rows}&mailto=${encodeURIComponent(CROSSREF_MAILTO)}`,
    { headers: HEADERS }
  )
  if (!res.ok) return { items: [], works: [], diagnostic: res.error }
  const works = (res.data?.message?.items ?? []).filter((w) => Boolean(w.DOI))
  return {
    items: works.map((w) => workToCsl(w, w.DOI, false)),
    works
  }
}

export async function searchCrossRef(
  query: string,
  rows = 5,
  options: { bibliographic?: boolean } = {}
): Promise<CslItem[]> {
  const res = await searchCrossRefDetailed(query, rows, options)
  return res.items
}

interface DoiOrgCslJson {
  type?: string
  title?: string | string[]
  author?: { given?: string; family?: string; literal?: string; name?: string }[]
  'container-title'?: string | string[]
  volume?: string | number
  issue?: string | number
  page?: string
  DOI?: string
  ISSN?: string | string[]
  ISBN?: string | string[]
  publisher?: string
  'publisher-place'?: string
  URL?: string
  abstract?: string
  issued?: { 'date-parts'?: (number | string)[][] }
}

function firstString(v?: string | string[]): string | undefined {
  if (Array.isArray(v)) return v[0]?.trim() || undefined
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

/** Fallback DOI resolver via doi.org CSL-JSON content negotiation (catches mEDRA, JaLC, regional/Arabic DOIs). */
export async function resolveDoiOrgCslJson(
  doi: string
): Promise<{ item: CslItem | null; diagnostic?: FetchDiagnostic }> {
  const cleaned = cleanDoi(doi)
  if (!/^10\.\d{4,}\//.test(cleaned)) return { item: null }

  const res = await fetchJsonDetailed<DoiOrgCslJson>(
    `https://doi.org/${encodeURIComponent(cleaned)}`,
    {
      headers: {
        Accept: 'application/vnd.citationstyles.csl+json',
        'User-Agent': HEADERS['User-Agent']
      }
    }
  )
  if (!res.ok) return { item: null, diagnostic: res.error }

  const raw = res.data
  const title = cleanTitle(firstString(raw.title))
  if (!title) return { item: null }

  const rawDateParts = raw.issued?.['date-parts']?.[0]
  const numericYear = rawDateParts?.[0] !== undefined ? Number(rawDateParts[0]) : NaN
  const authors: CslName[] = (raw.author ?? [])
    .map((a): CslName | null => {
      if (a.literal?.trim() || a.name?.trim()) return { literal: (a.literal ?? a.name)!.trim() }
      if (a.family?.trim() || a.given?.trim()) {
        return { family: a.family?.trim() ?? '', given: a.given?.trim() ?? '' }
      }
      return null
    })
    .filter((a): a is CslName => a !== null)

  const mappedType =
    (raw.type && CROSSREF_TYPES[raw.type]) ||
    ((raw.type as CslItemType | undefined) ?? 'article-journal')

  return {
    item: {
      id: slugId('doiorg', cleaned),
      type: mappedType,
      title,
      author: authors,
      'container-title': firstString(raw['container-title']),
      volume: raw.volume !== undefined ? String(raw.volume) : undefined,
      issue: raw.issue !== undefined ? String(raw.issue) : undefined,
      page: raw.page,
      DOI: cleanDoi(raw.DOI ?? cleaned) || cleaned,
      ISSN: firstString(raw.ISSN),
      ISBN: firstString(raw.ISBN),
      publisher: raw.publisher,
      'publisher-place': raw['publisher-place'],
      URL: raw.URL,
      abstract: raw.abstract ? stripHtml(raw.abstract) : undefined,
      issued: Number.isFinite(numericYear) ? { 'date-parts': [[numericYear]] } : undefined,
      _sourceFormat: 'doi',
      _parseConfidence: 0.95
    }
  }
}
