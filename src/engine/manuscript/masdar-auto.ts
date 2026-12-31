import type { CslItem } from '../types'
import { cleanDoi } from '../shared/text'
import { canonicalize1101PreprintDoi } from '../parser/plain-text'
import { resolveOpenAlexOaLocations, type OpenAlexOaLocationsResult } from '../resolver/openalex'
import { europePmcPdfUrl } from '../resolver/europepmc'
import { buildProxiedUrl } from './library-proxy'

export type MasdarCandidateSource = 'openalex' | 'arxiv' | 'unpaywall' | 'library_proxy' | 'europe_pmc'

export interface MasdarOaCandidate {
  url: string
  source: MasdarCandidateSource
  preferPdf: boolean
}

export interface UnpaywallLocationLike {
  url?: string | null
  url_for_pdf?: string | null
  url_for_landing_page?: string | null
  host_type?: string | null
}

export interface UnpaywallResponseLike {
  is_oa?: boolean
  best_oa_location?: UnpaywallLocationLike | null
  oa_locations?: UnpaywallLocationLike[] | null
}

export interface CollectOaCandidatesOptions {
  unpaywallEmail?: string
  libraryProxyPrefixes?: string[]
  signal: AbortSignal
  fetchUnpaywall?: (doi: string, email: string | undefined, signal: AbortSignal) => Promise<unknown>
  fetchOpenAlexOa?: (doi: string) => Promise<OpenAlexOaLocationsResult | null>
}

const ARXIV_ID_RE = /(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z]{2})?\/\d{7}(?:v\d+)?)/i
const CSHL_JOURNAL_SUFFIX_RE =
  /^10\.1101\/(?:gr|gad|cshperspect|cshprotocols|cshsymp|rnajournal|lm|pdb)\./i

/** Derive a direct arXiv PDF URL from an arXiv DataCite DOI (`10.48550/arXiv.*`) or arXiv URL. */
export function extractArxivPdfUrl(item: Pick<CslItem, 'DOI' | 'URL'>): string | null {
  const doi = item.DOI ? cleanDoi(item.DOI) : ''
  const doiMatch = doi.match(/^10\.48550\/arXiv\.(.+)$/i)
  if (doiMatch?.[1]) {
    const id = doiMatch[1].trim()
    if (ARXIV_ID_RE.test(id)) return `https://arxiv.org/pdf/${id}.pdf`
  }
  const url = item.URL?.trim() ?? ''
  const urlMatch = url.match(/https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/([^?#]+?)(?:\.pdf)?$/i)
  if (urlMatch?.[1] && ARXIV_ID_RE.test(urlMatch[1])) {
    return `https://arxiv.org/pdf/${urlMatch[1]}.pdf`
  }
  return null
}

/** Derive direct bioRxiv / medRxiv `.full.pdf` URLs for `10.1101/*` preprint DOIs (excluding CSHL journals). */
export function extractBiorxivMedrxivPdfUrls(
  item: Pick<CslItem, 'DOI' | 'URL' | 'container-title'>
): string[] {
  const doi = item.DOI ? canonicalize1101PreprintDoi(cleanDoi(item.DOI)) : ''
  if (!doi || !/^10\.1101\//i.test(doi) || CSHL_JOURNAL_SUFFIX_RE.test(doi)) return []
  const hint = `${item.URL ?? ''} ${item['container-title'] ?? ''}`.toLowerCase()
  if (hint.includes('medrxiv')) return [`https://www.medrxiv.org/content/${doi}.full.pdf`]
  if (hint.includes('biorxiv')) return [`https://www.biorxiv.org/content/${doi}.full.pdf`]
  return [
    `https://www.biorxiv.org/content/${doi}.full.pdf`,
    `https://www.medrxiv.org/content/${doi}.full.pdf`
  ]
}

/** Build the primary publisher/DOI target URL used for institutional library proxy fallback. */
export function buildTargetAccessUrl(item: Pick<CslItem, 'DOI' | 'URL'>): string | null {
  const doi = item.DOI ? cleanDoi(item.DOI) : ''
  if (doi) return `https://doi.org/${doi}`
  const url = item.URL?.trim() ?? ''
  if (/^https?:\/\//i.test(url)) return url
  return null
}

/**
 * Masdar Auto OA PDF waterfall (zero-config first, then optional Unpaywall and library proxy):
 * 1. OpenAlex `best_oa_location.pdf_url`, green-OA `locations[].pdf_url`, `open_access.oa_url`
 * 2. Europe PMC direct PDF (when PMCID is known locally or discovered via OpenAlex `ids.pmcid`)
 * 3. arXiv & bioRxiv/medRxiv direct PDFs
 * 4. Unpaywall `best_oa_location` + `oa_locations[]` (repository PDFs preferred)
 * 5. Configured HTTPS institutional library proxy prefixes (Ladder Step 4)
 */
export async function collectOaPdfCandidates(
  canonical: Pick<CslItem, 'DOI' | 'URL' | 'PMCID' | 'container-title'>,
  options: CollectOaCandidatesOptions
): Promise<{ candidates: MasdarOaCandidate[]; primaryProxyUrl?: string; discoveredPmcid?: string }> {
  const candidates: MasdarOaCandidate[] = []
  const seen = new Set<string>()
  const push = (url: string | null | undefined, source: MasdarCandidateSource, preferPdf: boolean) => {
    const trimmed = url?.trim()
    if (!trimmed || !/^https?:\/\//i.test(trimmed)) return
    const key = trimmed.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    candidates.push({ url: trimmed, source, preferPdf })
  }

  const doi = canonical.DOI ? cleanDoi(canonical.DOI) : ''
  let discoveredPmcid: string | undefined

  // 1. OpenAlex (zero-config OA discovery across best_oa_location + all green-OA locations[])
  if (doi) {
    try {
      const fetchOa = options.fetchOpenAlexOa ?? resolveOpenAlexOaLocations
      const oa = await fetchOa(doi)
      if (oa) {
        if (oa.pmcid) discoveredPmcid = oa.pmcid
        push(oa.pdfUrl, 'openalex', true)
        for (const extraPdf of oa.extraPdfUrls ?? []) {
          push(extraPdf, 'openalex', true)
        }
        push(oa.oaUrl, 'openalex', /\.pdf(?:$|[?#])/i.test(oa.oaUrl ?? ''))
        push(oa.landingUrl, 'openalex', false)
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
    }
  }

  // 2. Europe PMC direct PDF render fallback (when PMCID is available and JATS failed or returned 500)
  const effectivePmcid = canonical.PMCID ?? discoveredPmcid
  if (effectivePmcid) {
    push(europePmcPdfUrl(effectivePmcid), 'europe_pmc', true)
  }

  // 3. arXiv & bioRxiv/medRxiv direct PDFs
  const arxivPdf = extractArxivPdfUrl(canonical)
  if (arxivPdf) push(arxivPdf, 'arxiv', true)
  for (const rxivPdf of extractBiorxivMedrxivPdfUrls(canonical)) {
    push(rxivPdf, 'openalex', true)
  }

  // 4. Unpaywall (requires user email; iterates best_oa_location + oa_locations[] preferring repository PDFs)
  const email = options.unpaywallEmail?.trim()
  if (doi && email && options.fetchUnpaywall) {
    try {
      const res = (await options.fetchUnpaywall(doi, email, options.signal)) as UnpaywallResponseLike | null
      if (res?.is_oa) {
        if (res.best_oa_location) {
          push(res.best_oa_location.url_for_pdf, 'unpaywall', true)
          push(res.best_oa_location.url, 'unpaywall', /\.pdf(?:$|[?#])/i.test(res.best_oa_location.url ?? ''))
          push(res.best_oa_location.url_for_landing_page, 'unpaywall', false)
        }
        const extraLocs = [...(res.oa_locations ?? [])].sort((a, b) => {
          const aScore = (a.host_type === 'repository' ? 2 : 0) + (a.url_for_pdf ? 1 : 0)
          const bScore = (b.host_type === 'repository' ? 2 : 0) + (b.url_for_pdf ? 1 : 0)
          return bScore - aScore
        })
        for (const loc of extraLocs) {
          push(loc.url_for_pdf, 'unpaywall', true)
          push(loc.url, 'unpaywall', /\.pdf(?:$|[?#])/i.test(loc.url ?? ''))
          push(loc.url_for_landing_page, 'unpaywall', false)
        }
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
    }
  }

  // 5. Institutional library proxy prefixes (Ladder Step 4 — HTTPS only, no login webview)
  let primaryProxyUrl: string | undefined
  const targetUrl = buildTargetAccessUrl(canonical)
  const proxies = (options.libraryProxyPrefixes ?? []).map((p) => p.trim()).filter(Boolean)
  if (targetUrl && proxies.length > 0) {
    for (const prefix of proxies) {
      const proxied = buildProxiedUrl(prefix, targetUrl)
      if (!proxied) continue
      if (!primaryProxyUrl) primaryProxyUrl = proxied
      push(proxied, 'library_proxy', false)
    }
  }

  return {
    candidates,
    ...(primaryProxyUrl ? { primaryProxyUrl } : {}),
    ...(discoveredPmcid ? { discoveredPmcid } : {})
  }
}
