import type { CslItem, CslName } from '../types'
import { fetchJsonOrNull } from '../network/http'
import { cleanDoi, hybridTitleSimilarity, issuedYear, normalizeUnicodeText, stripHtml } from '../shared/text'

const EUTILS_BASE = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils'

interface PubMedArticleId {
  idtype: string
  value: string
}

interface PubMedArticle {
  uid: string
  title: string
  authors: { name: string; authtype: string }[]
  source: string
  volume: string
  issue: string
  pages: string
  pubdate: string
  doi?: string
  elocationid?: string
  articleids?: PubMedArticleId[]
  fulljournalname: string
  sortpubdate: string
}

interface PubMedSearchResponse {
  esearchresult?: { idlist?: string[] }
}

function extractIdFromArticle(article: PubMedArticle, kind: 'doi' | 'pmc'): string | undefined {
  const fromIds = article.articleids?.find((id) => id.idtype?.toLowerCase() === kind)?.value
  if (fromIds?.trim()) {
    return kind === 'doi' ? cleanDoi(fromIds) : fromIds.replace(/^PMC/i, 'PMC').trim()
  }
  if (kind === 'doi') {
    if (article.doi?.trim()) return cleanDoi(article.doi.trim())
    const fromEloc = article.elocationid?.match(/\b10\.\d{4,}\/[^\s,;]+/)?.[0]
    return fromEloc ? cleanDoi(fromEloc) : undefined
  }
  return undefined
}

/** PubMed formats authors as `Surname(s) INITIALS` (e.g. `Al Serouri A`, `van der Berg JM`). */
function parsePubMedAuthor(rawName: string): CslName {
  const trimmed = rawName.trim()
  const parts = trimmed.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    const last = parts[parts.length - 1]!
    if (/^[A-Z]{1,4}$/.test(last)) {
      return { family: parts.slice(0, -1).join(' '), given: last }
    }
    return { family: parts[0]!, given: parts.slice(1).join(' ') }
  }
  return { literal: trimmed }
}

function articleToCsl(article: PubMedArticle, pmid: string): CslItem | null {
  if (!article?.title) return null
  const authors: CslName[] = (article.authors ?? []).map((a) => parsePubMedAuthor(a.name))
  const yearMatch = article.sortpubdate?.match(/^(\d{4})/) ?? article.pubdate?.match(/^(\d{4})/)
  const year = yearMatch ? parseInt(yearMatch[1]!, 10) : undefined

  return {
    id: `pmid-${pmid}`,
    type: 'article-journal',
    title: stripHtml(article.title),
    author: authors,
    'container-title': article.fulljournalname || article.source,
    volume: article.volume || undefined,
    issue: article.issue || undefined,
    page: article.pages || undefined,
    DOI: extractIdFromArticle(article, 'doi'),
    PMID: pmid,
    PMCID: extractIdFromArticle(article, 'pmc'),
    issued: year ? { 'date-parts': [[year]] } : undefined,
    _sourceFormat: 'pmid',
    _parseConfidence: 1.0
  }
}

function buildPubMedSearchTerm(item: CslItem, exact: boolean, includeYear: boolean): string | null {
  if (!item.title) return null
  const cleanedTitle = stripHtml(item.title).replace(/["[\]]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!cleanedTitle) return null

  const parts: string[] = []
  if (exact) {
    parts.push(`"${cleanedTitle}"[Title]`)
  } else {
    const words = normalizeUnicodeText(cleanedTitle)
      .split(/\s+/)
      .filter((w) => w.length >= 3)
      .slice(0, 10)
    if (words.length === 0) return null
    parts.push(`(${words.join(' AND ')})[Title]`)
  }

  const author = (item.author?.[0]?.family ?? item.author?.[0]?.literal)?.trim()
  const year = issuedYear(item)
  if (author && author.length >= 2) parts.push(`${author}[Author]`)
  if (includeYear && year) parts.push(`${year}[DP]`)
  return parts.join(' AND ')
}

export async function resolvePmid(pmid: string): Promise<CslItem | null> {
  const cleaned = pmid.replace(/^pmid:?\s*/i, '').replace(/\D/g, '')
  if (!/^\d+$/.test(cleaned)) return null

  const data = await fetchJsonOrNull<{ result: Record<string, PubMedArticle> }>(
    `${EUTILS_BASE}/esummary.fcgi?db=pubmed&id=${cleaned}&retmode=json`
  )
  const article = data?.result?.[cleaned]
  return article ? articleToCsl(article, cleaned) : null
}

/** Batch-resolve multiple PMIDs in a single `esummary.fcgi` roundtrip (respects NCBI 3 req/s cap). */
export async function resolvePmidsBatch(pmids: string[]): Promise<CslItem[]> {
  const cleaned = Array.from(
    new Set(
      pmids
        .map((p) => p.replace(/^pmid:?\s*/i, '').replace(/\D/g, ''))
        .filter((p) => /^\d+$/.test(p))
    )
  )
  if (cleaned.length === 0) return []
  if (cleaned.length === 1) {
    const single = await resolvePmid(cleaned[0]!)
    return single ? [single] : []
  }

  const data = await fetchJsonOrNull<{ result: Record<string, PubMedArticle> }>(
    `${EUTILS_BASE}/esummary.fcgi?db=pubmed&id=${cleaned.join(',')}&retmode=json`
  )
  if (!data?.result) return []

  const items: CslItem[] = []
  for (const id of cleaned) {
    const article = data.result[id]
    const csl = article ? articleToCsl(article, id) : null
    if (csl) items.push(csl)
  }
  return items
}

/** Look up a PubMed record by DOI when Crossref/OpenAlex miss (common for biomedical articles). */
export async function resolvePubMedByDoi(doi: string): Promise<CslItem | null> {
  const normalized = cleanDoi(doi)
  if (!/^10\.\d{4,}\//.test(normalized)) return null

  const params = new URLSearchParams({ db: 'pubmed', term: `${normalized}[doi]`, retmax: '1', retmode: 'json' })
  const data = await fetchJsonOrNull<PubMedSearchResponse>(`${EUTILS_BASE}/esearch.fcgi?${params.toString()}`)
  const pmid = data?.esearchresult?.idlist?.[0]
  return pmid ? resolvePmid(pmid) : null
}

/** Convert a PMCID (with or without leading "PMC") to a PMID via e-utilities elink. */
export async function pmcidToPmid(pmcid: string): Promise<string | null> {
  const cleaned = pmcid.replace(/^PMC/i, '')
  if (!/^\d+$/.test(cleaned)) return null

  const data = await fetchJsonOrNull<{
    linksets?: { linksetdbs?: { dbto: string; links: string[] }[] }[]
  }>(`${EUTILS_BASE}/elink.fcgi?dbfrom=pmc&db=pubmed&id=${cleaned}&retmode=json`)
  const pmid = data?.linksets?.[0]?.linksetdbs?.find((db) => db.dbto === 'pubmed')?.links?.[0]
  return pmid && /^\d+$/.test(pmid) ? pmid : null
}

export async function resolvePmcid(pmcid: string): Promise<CslItem | null> {
  const pmid = await pmcidToPmid(pmcid)
  return pmid ? resolvePmid(pmid) : null
}

async function runEsearch(term: string, limit: number): Promise<string[]> {
  const params = new URLSearchParams({ db: 'pubmed', term, retmax: String(limit), retmode: 'json' })
  const data = await fetchJsonOrNull<PubMedSearchResponse>(`${EUTILS_BASE}/esearch.fcgi?${params.toString()}`)
  return data?.esearchresult?.idlist ?? []
}

export async function searchPubMed(item: CslItem, limit = 5): Promise<CslItem[]> {
  const exactTerm = buildPubMedSearchTerm(item, true, true)
  if (!exactTerm) return []

  let idlist = await runEsearch(exactTerm, limit)
  // Fallback: unquoted top title tokens without `[DP]` when exact quotes miss (subtitles, punctuation, ±1y ePub skew).
  if (idlist.length === 0) {
    const looseTerm = buildPubMedSearchTerm(item, false, false)
    if (looseTerm && looseTerm !== exactTerm) {
      idlist = await runEsearch(looseTerm, limit)
    }
  }
  if (idlist.length === 0) return []
  return resolvePmidsBatch(idlist)
}

export async function findDoiByTitle(item: CslItem): Promise<CslItem | null> {
  if (!item.title) return null

  const candidates = await searchPubMed(item, 5)
  let bestMatch: CslItem | null = null
  let bestScore = 0
  const localYear = issuedYear(item)

  for (const candidate of candidates) {
    if (!candidate.DOI || !candidate.title) continue
    const candidateYear = issuedYear(candidate)
    if (localYear && candidateYear && Math.abs(localYear - candidateYear) > 1) continue

    const score = hybridTitleSimilarity(item.title, candidate.title)
    if (score > bestScore && score >= 0.8) {
      bestScore = score
      bestMatch = candidate
    }
  }

  return bestMatch
}
