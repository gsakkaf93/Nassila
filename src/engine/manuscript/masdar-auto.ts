import type { CslItem } from '../types'
import { cleanDoi } from '../shared/text'
import { resolveOpenAlexOaLocations } from '../resolver/openalex'
import { buildProxiedUrl } from './library-proxy'

export type MasdarCandidateSource = 'openalex' | 'arxiv' | 'unpaywall' | 'library_proxy'

export interface MasdarOaCandidate {
  url: string
  source: MasdarCandidateSource
  preferPdf: boolean
}

export interface UnpaywallLocationLike {
  url?: string | null
  url_for_pdf?: string | null
  url_for_landing_page?: string | null
}

export interface UnpaywallResponseLike {
  is_oa?: boolean
  best_oa_location?: UnpaywallLocationLike | null
}

export interface CollectOaCandidatesOptions {
  unpaywallEmail?: string
  libraryProxyPrefixes?: string[]
  signal: AbortSignal
  fetchUnpaywall?: (doi: string, email: string | undefined, signal: AbortSignal) => Promise<unknown>
  fetchOpenAlexOa?: (doi: string) => Promise<{ pdfUrl?: string; oaUrl?: string; landingUrl?: string } | null>
}

const ARXIV_ID_RE = /(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z]{2})?\/\d{7}(?:v\d+)?)/i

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
 * 1. OpenAlex `best_oa_location.pdf_url` / `open_access.oa_url`
 * 2. arXiv direct PDF
 * 3. Unpaywall (when `unpaywallEmail` is configured)
 * 4. Configured HTTPS institutional library proxy prefixes (Ladder Step 4)
 */
export async function collectOaPdfCandidates(
  canonical: Pick<CslItem, 'DOI' | 'URL'>,
  options: CollectOaCandidatesOptions
): Promise<{ candidates: MasdarOaCandidate[]; primaryProxyUrl?: string }> {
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

  // 1. OpenAlex (zero-config OA discovery)
  if (doi) {
    try {
      const fetchOa = options.fetchOpenAlexOa ?? resolveOpenAlexOaLocations
      const oa = await fetchOa(doi)
      if (oa) {
        push(oa.pdfUrl, 'openalex', true)
        push(oa.oaUrl, 'openalex', /\.pdf(?:$|[?#])/i.test(oa.oaUrl ?? ''))
        push(oa.landingUrl, 'openalex', false)
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
    }
  }

  // 2. arXiv direct PDF
  const arxivPdf = extractArxivPdfUrl(canonical)
  if (arxivPdf) push(arxivPdf, 'arxiv', true)

  // 3. Unpaywall (requires user email)
  const email = options.unpaywallEmail?.trim()
  if (doi && email && options.fetchUnpaywall) {
    try {
      const res = (await options.fetchUnpaywall(doi, email, options.signal)) as UnpaywallResponseLike | null
      if (res?.is_oa && res.best_oa_location) {
        push(res.best_oa_location.url_for_pdf, 'unpaywall', true)
        push(res.best_oa_location.url, 'unpaywall', /\.pdf(?:$|[?#])/i.test(res.best_oa_location.url ?? ''))
        push(res.best_oa_location.url_for_landing_page, 'unpaywall', false)
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
    }
  }

  // 4. Institutional library proxy prefixes (Ladder Step 4 — HTTPS only, no login webview)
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

  return { candidates, primaryProxyUrl }
}
