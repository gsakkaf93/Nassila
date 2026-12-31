import type { CslItem, CslItemType, CslName } from '../types'
import { fetchJsonDetailed, type FetchDiagnostic } from '../network/http'
import { cleanDoi, slugId, stripHtml } from '../shared/text'

const DATACITE_API = 'https://api.datacite.org/dois'
const HEADERS = { Accept: 'application/json' }

export interface DataCiteRelatedIdentifier {
  relationType?: string
  relatedIdentifier?: string
  relatedIdentifierType?: string
}

export interface DataCiteAttributes {
  doi: string
  titles?: { title: string }[]
  creators?: { name?: string; givenName?: string; familyName?: string; nameType?: string }[]
  publisher?: { name?: string } | string
  publicationYear?: number
  types?: { resourceTypeGeneral?: string; resourceType?: string }
  descriptions?: { description: string }[]
  url?: string
  version?: string
  container?: { title?: string; volume?: string; issue?: string; firstPage?: string; lastPage?: string }
  relatedIdentifiers?: DataCiteRelatedIdentifier[]
}

const DATACITE_TYPES: Record<string, CslItemType> = {
  Dataset: 'dataset',
  Software: 'software',
  Text: 'report',
  Report: 'report',
  Dissertation: 'thesis',
  Book: 'book',
  BookChapter: 'chapter',
  ConferencePaper: 'paper-conference',
  ConferenceProceeding: 'paper-conference',
  JournalArticle: 'article-journal',
  Preprint: 'article',
  Standard: 'standard',
  Collection: 'collection',
  Image: 'graphic',
  Audiovisual: 'motion_picture',
  Sound: 'song',
  InteractiveResource: 'software',
  Model: 'dataset',
  Workflow: 'software',
  OutputManagementPlan: 'report',
  PeerReview: 'review',
  Other: 'document',
  ComputationalNotebook: 'software'
}

const DATACITE_PREFIXES = [
  '10.5281/', '10.5282/', '10.48550/', '10.6084/', '10.5066/', '10.5061/',
  '10.17632/', '10.7910/', '10.5072/', '10.15468/', '10.14454/', '10.22002/',
  '10.4121/', '10.25384/', '10.17605/', '10.24433/', '10.25430/', '10.5255/',
  '10.23728/', '10.25495/'
]

function mapCreators(creators?: DataCiteAttributes['creators']): CslName[] {
  return (creators ?? []).map((c) =>
    c.nameType === 'Organizational' || (!c.familyName && c.name)
      ? { literal: c.name ?? '' }
      : { family: c.familyName ?? '', given: c.givenName ?? '' }
  )
}

function attrToCsl(attr: DataCiteAttributes, idDoi: string, full: boolean): CslItem {
  const publisher = typeof attr.publisher === 'string' ? attr.publisher : attr.publisher?.name
  const resType = attr.types?.resourceType
  const type = /\bpre-?print\b/i.test(resType ?? '')
    ? 'article'
    : (DATACITE_TYPES[attr.types?.resourceTypeGeneral ?? ''] ?? 'document')
  const c = full ? attr.container : undefined
  const page = c?.firstPage ? (c.lastPage ? `${c.firstPage}-${c.lastPage}` : c.firstPage) : undefined
  const doi = cleanDoi(attr.doi || idDoi)
  const rawTitle = attr.titles?.[0]?.title

  return {
    id: slugId('datacite', doi || idDoi),
    type,
    title: rawTitle ? stripHtml(rawTitle) : undefined,
    author: mapCreators(attr.creators),
    DOI: doi || attr.doi,
    URL: attr.url,
    publisher,
    version: attr.version,
    ...(full && attr.descriptions?.[0]?.description ? { abstract: stripHtml(attr.descriptions[0].description) } : {}),
    'container-title': c?.title,
    volume: c?.volume,
    issue: c?.issue,
    page,
    genre: resType,
    issued: attr.publicationYear ? { 'date-parts': [[attr.publicationYear]] } : undefined,
    _sourceFormat: 'doi',
    _parseConfidence: 1.0
  }
}

export function isDataCiteDoi(doi: string): boolean {
  const cleaned = cleanDoi(doi)
  return DATACITE_PREFIXES.some((p) => cleaned.startsWith(p))
}

export async function resolveDataCiteDoiWithSignals(
  doi: string
): Promise<{
  item: CslItem | null
  relatedIdentifiers?: DataCiteRelatedIdentifier[]
  diagnostic?: FetchDiagnostic
}> {
  const cleaned = cleanDoi(doi)
  if (!cleaned) return { item: null }
  const res = await fetchJsonDetailed<{ data: { attributes: DataCiteAttributes } }>(
    `${DATACITE_API}/${encodeURIComponent(cleaned)}`,
    { headers: HEADERS }
  )
  if (!res.ok) return { item: null, diagnostic: res.error }
  const attr = res.data?.data?.attributes
  if (!attr) return { item: null }
  return {
    item: attrToCsl(attr, cleaned, true),
    relatedIdentifiers: attr.relatedIdentifiers
  }
}

export async function resolveDataCiteDoi(doi: string): Promise<CslItem | null> {
  const res = await resolveDataCiteDoiWithSignals(doi)
  return res.item
}

export async function searchDataCite(query: string, resourceType?: string, rows = 5): Promise<CslItem[]> {
  const filter = resourceType ? `&resource-type-id=${encodeURIComponent(resourceType)}` : ''
  const res = await fetchJsonDetailed<{ data: { attributes: DataCiteAttributes }[] }>(
    `${DATACITE_API}?query=${encodeURIComponent(query)}&page[size]=${rows}${filter}`,
    { headers: HEADERS }
  )
  if (!res.ok) return []
  return (res.data?.data ?? []).map((entry) => attrToCsl(entry.attributes, entry.attributes.doi, false))
}
