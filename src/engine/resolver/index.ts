import type { CslItem } from '../types'
import { resolveDoi, resolveDoiOrgCslJson } from './crossref'
import { resolvePmcid, resolvePmid } from './pubmed'
import { resolveIsbn } from './isbn'
import { resolveUrl, normalizeDoiFromMeta } from './url'
import { isDataCiteDoi, resolveDataCiteDoi } from './datacite'
import { parseArxivId, resolveArxiv } from './arxiv'
import { parseZenodoUrlOrDoi, resolveZenodoRecord } from './zenodo'
import { parseGitHubUrl, resolveGitHubRepository } from './github'
import { cleanDoi } from '../shared/text'

export type IdentifierType = 'doi' | 'isbn' | 'pmid' | 'pmcid' | 'arxiv' | 'url' | 'unknown'

export function detectIdentifierType(input: string): IdentifierType {
  const trimmed = input.trim()
  if (!trimmed) return 'unknown'

  // 1. DOI (note: 10.48550/arXiv.* is a DataCite DOI and resolves cleanly under 'doi')
  if (/(?:doi\.org\/|doi:\s*)?(10\.\d{4,9}\/[^\s?#]+)/i.test(trimmed)) {
    return 'doi'
  }

  // 2. arXiv (bare `arXiv:1706.03762`, `1706.03762`, `cs.CL/0101001`, or arxiv.org URL)
  if (
    /^arxiv:\s*/i.test(trimmed) ||
    /arxiv\.org\/(?:abs|pdf)\//i.test(trimmed) ||
    /^\d{4}\.\d{4,5}(?:v\d+)?$/i.test(trimmed) ||
    /^[a-z-]+(?:\.[a-z]{2})?\/\d{7}(?:v\d+)?$/i.test(trimmed)
  ) {
    if (parseArxivId(trimmed)) return 'arxiv'
  }

  // 3. PMCID (word-bounded so random text containing "pmc" doesn't match)
  if (
    /\bPMC(?:ID)?[:/\s-]*(?:PMC)?(\d+)\b/i.test(trimmed) ||
    /pmc\.ncbi\.nlm\.nih\.gov\/articles\/PMC(\d+)/i.test(trimmed) ||
    /ncbi\.nlm\.nih\.gov\/pmc\/articles\/PMC(\d+)/i.test(trimmed)
  ) {
    return 'pmcid'
  }

  // 4. PMID (PubMed URL, explicit `PMID:` prefix, or bare 6–9 digit PubMed ID)
  if (
    /pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/i.test(trimmed) ||
    /ncbi\.nlm\.nih\.gov\/pubmed\/(\d+)/i.test(trimmed)
  ) {
    return 'pmid'
  }
  if (/^PMID:?\s*\d{1,9}\b$/i.test(trimmed) || /^\d{6,9}$/.test(trimmed)) {
    return 'pmid'
  }

  // 5. ISBN
  const isbnClean = trimmed.replace(/^isbn(?:-1[03])?:?\s*/i, '').replace(/[-\s]/g, '')
  if (/^\d{9}[\dX]$/i.test(isbnClean) || /^(?:978|979)\d{10}$/.test(isbnClean)) {
    return 'isbn'
  }

  // 6. Generic URL
  if (/^https?:\/\//i.test(trimmed)) {
    return 'url'
  }

  return 'unknown'
}

export function cleanIdentifier(input: string, type: IdentifierType): string {
  const trimmed = input.trim()
  switch (type) {
    case 'doi': {
      const normalized = normalizeDoiFromMeta(trimmed)
      if (normalized) return normalized
      const match = trimmed.match(/10\.\d{4,9}\/[^\s?#]+/i)?.[0]
      return cleanDoi(match ?? trimmed)
    }
    case 'arxiv': {
      const parsed = parseArxivId(trimmed)
      return parsed ? parsed.id : trimmed.replace(/^arxiv:\s*/i, '').trim()
    }
    case 'pmcid': {
      const match = trimmed.match(/(?:PMC(?:ID)?[:/\s-]*(?:PMC)?)?(\d+)/i)?.[1]
      return match ? `PMC${match}` : trimmed
    }
    case 'pmid': {
      const urlMatch = trimmed.match(/(?:pubmed\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov\/pubmed)\/(\d+)/i)?.[1]
      if (urlMatch) return urlMatch
      return trimmed.replace(/^pmid:?\s*/i, '').replace(/\D/g, '')
    }
    case 'isbn':
      return trimmed.replace(/^isbn(?:-1[03])?:?\s*/i, '').replace(/[-\s]/g, '')
    default:
      return trimmed
  }
}

export async function resolveIdentifier(input: string): Promise<CslItem | null> {
  const type = detectIdentifierType(input)
  const cleaned = cleanIdentifier(input, type)

  switch (type) {
    case 'doi': {
      const zenodoId = parseZenodoUrlOrDoi(cleaned)
      if (zenodoId) {
        const zenodo = await resolveZenodoRecord(zenodoId)
        if (zenodo?.item) return zenodo.item
        const dcZenodo = await resolveDataCiteDoi(`10.5281/zenodo.${zenodoId}`)
        if (dcZenodo) return dcZenodo
      }
      if (isDataCiteDoi(cleaned)) {
        const dcResult = await resolveDataCiteDoi(cleaned)
        if (dcResult) return dcResult
      }
      const crResult = await resolveDoi(cleaned)
      if (crResult) return crResult
      const doiOrg = await resolveDoiOrgCslJson(cleaned)
      return doiOrg.item
    }
    case 'arxiv':
      return resolveArxiv(cleaned)
    case 'pmcid':
      return resolvePmcid(cleaned)
    case 'pmid':
      return resolvePmid(cleaned)
    case 'isbn':
      return resolveIsbn(cleaned)
    case 'url': {
      const zenodoId = parseZenodoUrlOrDoi(cleaned)
      if (zenodoId) {
        const zenodo = await resolveZenodoRecord(zenodoId)
        if (zenodo?.item) return zenodo.item
        const dcZenodo = await resolveDataCiteDoi(`10.5281/zenodo.${zenodoId}`)
        if (dcZenodo) return dcZenodo
      }
      const ghParsed = parseGitHubUrl(cleaned)
      if (ghParsed) {
        const gh = await resolveGitHubRepository(ghParsed.owner, ghParsed.repo, ghParsed.tag)
        if (gh?.item) return gh.item
      }
      return resolveUrl(cleaned)
    }
    default:
      return null
  }
}

export async function batchResolve(
  inputs: string[],
  onProgress?: (completed: number, total: number) => void
): Promise<(CslItem | null)[]> {
  const results: (CslItem | null)[] = []
  const concurrency = 3

  for (let i = 0; i < inputs.length; i += concurrency) {
    const batch = inputs.slice(i, i + concurrency)
    const batchResults = await Promise.all(batch.map(resolveIdentifier))
    results.push(...batchResults)
    onProgress?.(results.length, inputs.length)
  }

  return results
}
