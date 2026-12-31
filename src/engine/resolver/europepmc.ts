import type { CslItem, CslName } from '../types'
import { fetchJsonDetailed, type FetchDiagnostic } from '../network/http'
import { cleanDoi, slugId, stripHtml } from '../shared/text'

const EUROPE_PMC_SEARCH = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search'

interface EuropePmcAuthor {
  fullName?: string
  firstName?: string
  lastName?: string
  initials?: string
  collectiveName?: string
}

interface EuropePmcRecord {
  id?: string
  pmid?: string
  pmcid?: string
  doi?: string
  title?: string
  authorString?: string
  authorList?: { author?: EuropePmcAuthor[] }
  journalTitle?: string
  journalInfo?: {
    volume?: string
    issue?: string
    journal?: { title?: string; issn?: string }
  }
  pubYear?: string
  journalVolume?: string
  issue?: string
  pageInfo?: string
  abstractText?: string
  isOpenAccess?: string
  pubType?: string
}

interface EuropePmcSearchResponse {
  resultList?: { result?: EuropePmcRecord[] }
}

export interface EuropePmcDoiLookupResult {
  pmcid?: string
  pmid?: string
  isOpenAccess: boolean
  item?: CslItem
  diagnostic?: FetchDiagnostic
}

export function normalizePmcid(raw?: string | null): string | undefined {
  if (!raw?.trim()) return undefined
  const m = raw.trim().match(/(?:PMC)?(\d+)/i)
  return m?.[1] ? `PMC${m[1]}` : undefined
}

/** Direct Europe PMC PDF render URL (resilient fallback when JATS `fullTextXML` returns 500). */
export function europePmcPdfUrl(pmcid: string): string | null {
  const norm = normalizePmcid(pmcid)
  if (!norm) return null
  return `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${norm}&blobtype=pdf`
}

function parseAuthorString(raw?: string): CslName[] {
  if (!raw?.trim()) return []
  return raw
    .replace(/\.$/, '')
    .split(/\s*,\s*/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const parts = entry.split(/\s+/)
      if (parts.length >= 2 && /^[A-Z]{1,4}$/.test(parts[parts.length - 1]!)) {
        return { family: parts.slice(0, -1).join(' '), given: parts[parts.length - 1]! }
      }
      if (parts.length >= 2) {
        return { family: parts[0]!, given: parts.slice(1).join(' ') }
      }
      return { literal: entry }
    })
}

function mapAuthors(record: EuropePmcRecord): CslName[] {
  const list = record.authorList?.author
  if (list && list.length > 0) {
    return list
      .map((a): CslName | null => {
        if (a.collectiveName?.trim()) return { literal: a.collectiveName.trim() }
        if (a.lastName?.trim()) {
          return {
            family: a.lastName.trim(),
            given: (a.firstName ?? a.initials ?? '').trim()
          }
        }
        if (a.fullName?.trim()) return { literal: a.fullName.trim() }
        return null
      })
      .filter((a): a is CslName => a !== null)
  }
  return parseAuthorString(record.authorString)
}

function recordToCsl(record: EuropePmcRecord): CslItem | null {
  const title = record.title ? stripHtml(record.title).replace(/\.$/, '').trim() : undefined
  if (!title) return null
  const doi = record.doi ? cleanDoi(record.doi) || undefined : undefined
  const pmcid = normalizePmcid(record.pmcid)
  const pmid = record.pmid?.replace(/\D/g, '') || undefined
  const yearNum = record.pubYear ? Number.parseInt(record.pubYear, 10) : NaN
  const isPreprint = /\bpreprint\b/i.test(record.pubType ?? '')

  return {
    id: doi ? slugId('epmc', doi) : pmid ? `pmid-${pmid}` : pmcid ? `pmc-${pmcid}` : slugId('epmc', record.id ?? title),
    type: isPreprint ? 'article' : 'article-journal',
    ...(isPreprint ? { genre: 'Preprint' } : {}),
    title,
    author: mapAuthors(record),
    'container-title': record.journalTitle ?? record.journalInfo?.journal?.title,
    ISSN: record.journalInfo?.journal?.issn,
    volume: record.journalVolume ?? record.journalInfo?.volume,
    issue: record.issue ?? record.journalInfo?.issue,
    page: record.pageInfo,
    DOI: doi,
    PMID: pmid,
    PMCID: pmcid,
    issued: Number.isFinite(yearNum) ? { 'date-parts': [[yearNum]] } : undefined,
    abstract: record.abstractText ? stripHtml(record.abstractText) : undefined,
    _sourceFormat: doi ? 'doi' : 'pmid',
    _parseConfidence: 0.95
  }
}

export async function searchEuropePmc(
  query: string,
  limit = 5
): Promise<{ items: CslItem[]; diagnostic?: FetchDiagnostic }> {
  const trimmed = query.trim()
  if (!trimmed) return { items: [] }

  const params = new URLSearchParams({
    query: trimmed,
    format: 'json',
    resultType: 'core',
    pageSize: String(limit)
  })
  const res = await fetchJsonDetailed<EuropePmcSearchResponse>(
    `${EUROPE_PMC_SEARCH}?${params.toString()}`,
    { headers: { Accept: 'application/json' } }
  )
  if (!res.ok) return { items: [], diagnostic: res.error }

  const records = res.data.resultList?.result ?? []
  const items = records.map(recordToCsl).filter((item): item is CslItem => item !== null)
  return { items }
}

/** Query Europe PMC by DOI to discover OA PMCID / PMID when Crossref omits them. */
export async function lookupEuropePmcByDoi(doi: string): Promise<EuropePmcDoiLookupResult | null> {
  const cleaned = cleanDoi(doi)
  if (!/^10\.\d{4,}\//.test(cleaned)) return null

  const params = new URLSearchParams({
    query: `DOI:"${cleaned}"`,
    format: 'json',
    resultType: 'lite',
    pageSize: '1'
  })
  const res = await fetchJsonDetailed<EuropePmcSearchResponse>(
    `${EUROPE_PMC_SEARCH}?${params.toString()}`,
    { headers: { Accept: 'application/json' } }
  )
  if (!res.ok) return { isOpenAccess: false, diagnostic: res.error }

  const record = res.data.resultList?.result?.[0]
  if (!record) return null
  const pmcid = normalizePmcid(record.pmcid)
  const pmid = record.pmid?.replace(/\D/g, '') || undefined
  const isOpenAccess = record.isOpenAccess?.toUpperCase() === 'Y'
  return {
    pmcid,
    pmid,
    isOpenAccess,
    item: recordToCsl(record) ?? undefined
  }
}
