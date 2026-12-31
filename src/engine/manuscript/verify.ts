import type { CslItem, VerificationMismatch } from '../types'
import type { LayerVerdict } from './types'
import { THRESHOLDS } from './thresholds'
import {
  resolveDoi,
  resolveDoiOrgCslJson,
  resolveDoiWithSignals,
  searchCrossRef,
  searchCrossRefDetailed,
  type CrossRefWork
} from '../resolver/crossref'
import {
  resolveOpenAlexDoi,
  resolveOpenAlexDoiWithSignals,
  resolveOpenAlexPmid,
  resolveOpenAlexPmidWithSignals,
  searchOpenAlex,
  searchOpenAlexDetailed,
  type OpenAlexWork
} from '../resolver/openalex'
import { pmcidToPmid, resolvePmid, resolvePubMedByDoi, searchPubMed } from '../resolver/pubmed'
import {
  isDataCiteDoi,
  resolveDataCiteDoi,
  resolveDataCiteDoiWithSignals,
  searchDataCite,
  type DataCiteRelatedIdentifier
} from '../resolver/datacite'
import { searchEuropePmc } from '../resolver/europepmc'
import { searchArxivByTitle } from '../resolver/arxiv'
import { resolveIsbn } from '../resolver/isbn'
import { normalizeDoiFromMeta } from '../resolver/url'
import { canonicalize1101PreprintDoi, isJournalArticleUrl } from '../parser/plain-text'
import {
  cleanDoi,
  diceSimilarity,
  hybridTitleSimilarity,
  normalizeComparableText
} from '../shared/text'
import type { FetchDiagnostic } from '../network/http'
import {
  buildPreprintUpgradeSuggestion,
  detectPreprint,
  detectRetraction,
  type PreprintUpgradeSuggestion,
  type RetractionSignal
} from '../tasnif'

export type RegistrySource = 'crossref' | 'datacite' | 'pubmed' | 'openalex' | 'none'

export interface RegistryWorkSignals {
  crossref?: Pick<CrossRefWork, 'DOI' | 'type' | 'subtype' | 'institution' | 'publisher' | 'container-title' | 'update-to' | 'updated-by' | 'relation'>
  openalex?: Pick<OpenAlexWork, 'doi' | 'type' | 'is_retracted' | 'is_pulled' | 'primary_location' | 'best_oa_location' | 'locations'>
  datacite?: { relatedIdentifiers?: DataCiteRelatedIdentifier[] }
}

export interface RegistryResolution {
  source: RegistrySource
  canonical: CslItem | null
  l1: LayerVerdict
  signals?: RegistryWorkSignals
  retraction?: RetractionSignal
  preprintUpgrade?: PreprintUpgradeSuggestion
  diagnostics?: FetchDiagnostic[]
}

export interface MetadataAlignment {
  l2: LayerVerdict
  mismatchedFields: string[]
}

const ARABIC_SCRIPT_RE = /\p{Script=Arabic}/u
const LATIN_SCRIPT_RE = /[a-z]/i
const GREY_LIT_TYPES = new Set(['webpage', 'report', 'thesis', 'post', 'post-weblog'])

function hasAsciiLetters(s?: string): boolean {
  return Boolean(s && /[a-z]{3,}/i.test(s))
}

function isCrossScriptAuthors(a: string, b: string): boolean {
  const aAr = ARABIC_SCRIPT_RE.test(a)
  const bAr = ARABIC_SCRIPT_RE.test(b)
  const aLat = LATIN_SCRIPT_RE.test(a)
  const bLat = LATIN_SCRIPT_RE.test(b)
  return (aAr && bLat && !bAr) || (bAr && aLat && !aAr)
}

function looksScholarlyDespiteGreyType(item: CslItem): boolean {
  if (item.URL && isJournalArticleUrl(item.URL)) return true
  if (item.volume && item.page) return true
  const titleLen = normalizeComparableText(item.title ?? '').length
  const hasAuthor = Boolean(item.author?.length)
  const hasYear = Boolean(item.issued?.['date-parts']?.[0]?.[0])
  return hasAuthor && hasYear && titleLen >= 12
}

async function resolveDoiSafeCrossref(doi: string): Promise<{
  item: CslItem | null
  crossrefWork?: CrossRefWork
  diagnostic?: FetchDiagnostic
}> {
  if (typeof resolveDoiWithSignals === 'function') {
    const res = await resolveDoiWithSignals(doi)
    if (res) return res
  }
  if (typeof resolveDoi === 'function') {
    const item = await resolveDoi(doi)
    return { item }
  }
  return { item: null }
}

async function resolveDoiSafeOpenAlex(doi: string): Promise<{
  item: CslItem | null
  openalexWork?: OpenAlexWork
  diagnostic?: FetchDiagnostic
}> {
  if (typeof resolveOpenAlexDoiWithSignals === 'function') {
    const res = await resolveOpenAlexDoiWithSignals(doi)
    if (res) return res
  }
  if (typeof resolveOpenAlexDoi === 'function') {
    const item = await resolveOpenAlexDoi(doi)
    return { item }
  }
  return { item: null }
}

async function resolvePmidSafeOpenAlex(pmid: string): Promise<{
  item: CslItem | null
  openalexWork?: OpenAlexWork
  diagnostic?: FetchDiagnostic
}> {
  if (typeof resolveOpenAlexPmidWithSignals === 'function') {
    const res = await resolveOpenAlexPmidWithSignals(pmid)
    if (res) return res
  }
  if (typeof resolveOpenAlexPmid === 'function') {
    const item = await resolveOpenAlexPmid(pmid)
    return { item }
  }
  return { item: null }
}

async function resolveDoiSafeDataCite(doi: string): Promise<{
  item: CslItem | null
  relatedIdentifiers?: DataCiteRelatedIdentifier[]
  diagnostic?: FetchDiagnostic
}> {
  if (typeof resolveDataCiteDoiWithSignals === 'function') {
    const res = await resolveDataCiteDoiWithSignals(doi)
    if (res) return res
  }
  if (typeof resolveDataCiteDoi === 'function') {
    const item = await resolveDataCiteDoi(doi)
    return { item }
  }
  return { item: null }
}

async function searchCrossRefSafe(
  query: string,
  rows: number,
  options: { bibliographic?: boolean }
): Promise<{ items: CslItem[]; works: CrossRefWork[]; diagnostic?: FetchDiagnostic }> {
  if (typeof searchCrossRefDetailed === 'function') {
    const res = await searchCrossRefDetailed(query, rows, options)
    if (res) return res
  }
  if (typeof searchCrossRef === 'function') {
    const items = await searchCrossRef(query, rows, options)
    return { items: items ?? [], works: [] }
  }
  return { items: [], works: [] }
}

async function searchOpenAlexSafe(
  query: string,
  type: string | undefined,
  rows: number
): Promise<{ items: CslItem[]; works: OpenAlexWork[]; diagnostic?: FetchDiagnostic }> {
  if (typeof searchOpenAlexDetailed === 'function') {
    const res = await searchOpenAlexDetailed(query, type, rows)
    if (res) return res
  }
  if (typeof searchOpenAlex === 'function') {
    const items = await searchOpenAlex(query, type, rows)
    return { items: items ?? [], works: [] }
  }
  return { items: [], works: [] }
}

function buildSignals(
  crossrefWork?: CrossRefWork,
  openalexWork?: OpenAlexWork,
  dataciteRelated?: DataCiteRelatedIdentifier[]
): RegistryWorkSignals | undefined {
  const signals: RegistryWorkSignals = {}
  if (crossrefWork) {
    signals.crossref = {
      DOI: crossrefWork.DOI,
      type: crossrefWork.type,
      subtype: crossrefWork.subtype,
      institution: crossrefWork.institution,
      publisher: crossrefWork.publisher,
      'container-title': crossrefWork['container-title'],
      'update-to': crossrefWork['update-to'],
      'updated-by': crossrefWork['updated-by'],
      relation: crossrefWork.relation
    }
  }
  if (openalexWork) {
    signals.openalex = {
      doi: openalexWork.doi,
      type: openalexWork.type,
      is_retracted: openalexWork.is_retracted,
      is_pulled: openalexWork.is_pulled,
      primary_location: openalexWork.primary_location,
      best_oa_location: openalexWork.best_oa_location,
      locations: openalexWork.locations
    }
  }
  if (dataciteRelated && dataciteRelated.length > 0) {
    signals.datacite = { relatedIdentifiers: dataciteRelated }
  }
  return Object.keys(signals).length > 0 ? signals : undefined
}

async function finalizeResolution(
  item: CslItem,
  source: RegistrySource,
  canonical: CslItem,
  signals?: RegistryWorkSignals,
  diagnostics?: FetchDiagnostic[]
): Promise<RegistryResolution> {
  const retraction = signals
    ? detectRetraction({ crossref: signals.crossref, openalex: signals.openalex })
    : undefined
  const activeRetraction = retraction && retraction.status !== 'none' ? retraction : undefined

  let preprintUpgrade: PreprintUpgradeSuggestion | undefined
  const preprintDet = detectPreprint(canonical, {
    crossref: signals?.crossref,
    openalex: signals?.openalex
  })
  if (preprintDet.isPreprint && preprintDet.candidatePublishedDois.length > 0) {
    const pubDoi = preprintDet.candidatePublishedDois[0]!
    try {
      const pubRes = await resolveDoiSafeCrossref(pubDoi)
      const pubItem = pubRes.item ?? (await resolveDoiSafeOpenAlex(pubDoi)).item
      if (pubItem) {
        const suggestion = buildPreprintUpgradeSuggestion(
          { ...canonical, id: item.id, DOI: item.DOI ?? canonical.DOI },
          pubItem,
          preprintDet
        )
        if (suggestion) preprintUpgrade = suggestion
      }
    } catch {
      // Non-blocking: preprint upgrade enrichment never fails L1 resolution.
    }
  }

  return {
    source,
    canonical,
    l1: { status: 'pass' },
    ...(signals ? { signals } : {}),
    ...(activeRetraction ? { retraction: activeRetraction } : {}),
    ...(preprintUpgrade ? { preprintUpgrade } : {}),
    ...(diagnostics && diagnostics.length > 0 ? { diagnostics } : {})
  }
}

function mergeOpenAlexSupplementalFields(primary: CslItem, openalexItem: CslItem | null): CslItem {
  if (!openalexItem) return primary
  return {
    ...primary,
    PMCID: primary.PMCID ?? openalexItem.PMCID,
    PMID: primary.PMID ?? openalexItem.PMID,
    abstract: primary.abstract ?? openalexItem.abstract
  }
}

/** Shared multi-registry DOI resolver (DataCite / Crossref / OpenAlex singleton / PubMed / doi.org CSL-JSON). */
export async function resolveDoiAcrossRegistries(
  rawDoi: string,
  options: { enrichOpenAlexSignals?: boolean } = {}
): Promise<{
  source: RegistrySource
  canonical: CslItem | null
  signals?: RegistryWorkSignals
  diagnostics: FetchDiagnostic[]
}> {
  const diagnostics: FetchDiagnostic[] = []
  const doi = normalizeDoiFromMeta(rawDoi) ?? cleanDoi(rawDoi)
  if (!doi) return { source: 'crossref', canonical: null, diagnostics }

  const canonicalizedDoi = canonicalize1101PreprintDoi(doi)
  const doisToTry = canonicalizedDoi !== doi ? [doi, canonicalizedDoi] : [doi]

  const tryOpenAlexEnrich = async (resolvedDoi: string): Promise<{ item: CslItem | null; openalexWork?: OpenAlexWork }> => {
    if (options.enrichOpenAlexSignals === false) return { item: null }
    try {
      const oa = await resolveDoiSafeOpenAlex(resolvedDoi)
      return { item: oa.item, openalexWork: oa.openalexWork }
    } catch {
      return { item: null }
    }
  }

  for (const candidateDoi of doisToTry) {
    if (isDataCiteDoi(candidateDoi)) {
      const dc = await resolveDoiSafeDataCite(candidateDoi)
      if (dc.diagnostic) diagnostics.push(dc.diagnostic)
      if (dc.item) {
        const oaEnrich = await tryOpenAlexEnrich(candidateDoi)
        const merged = mergeOpenAlexSupplementalFields(dc.item, oaEnrich.item)
        const signals = buildSignals(undefined, oaEnrich.openalexWork, dc.relatedIdentifiers)
        return { source: 'datacite', canonical: merged, signals, diagnostics }
      }
    }

    const cr = await resolveDoiSafeCrossref(candidateDoi)
    if (cr.diagnostic) diagnostics.push(cr.diagnostic)
    if (cr.item) {
      const oaEnrich = await tryOpenAlexEnrich(candidateDoi)
      const merged = mergeOpenAlexSupplementalFields(cr.item, oaEnrich.item)
      const signals = buildSignals(cr.crossrefWork, oaEnrich.openalexWork)
      return { source: 'crossref', canonical: merged, signals, diagnostics }
    }
  }

  for (const candidateDoi of doisToTry) {
    const oa = await resolveDoiSafeOpenAlex(candidateDoi)
    if (oa.diagnostic) diagnostics.push(oa.diagnostic)
    if (oa.item) {
      const signals = buildSignals(undefined, oa.openalexWork)
      return { source: 'openalex', canonical: oa.item, signals, diagnostics }
    }
  }

  const pubmed = await resolvePubMedByDoi(doi)
  if (pubmed) return { source: 'pubmed', canonical: pubmed, diagnostics }

  if (typeof resolveDoiOrgCslJson === 'function') {
    const doiOrg = await resolveDoiOrgCslJson(doi)
    if (doiOrg.diagnostic) diagnostics.push(doiOrg.diagnostic)
    if (doiOrg.item) {
      return {
        source: isDataCiteDoi(doi) ? 'datacite' : 'crossref',
        canonical: doiOrg.item,
        diagnostics
      }
    }
  }

  return { source: 'crossref', canonical: null, diagnostics }
}

async function resolvePmidAcrossRegistries(rawPmid: string): Promise<{
  source: RegistrySource
  canonical: CslItem | null
  signals?: RegistryWorkSignals
  diagnostics: FetchDiagnostic[]
}> {
  const diagnostics: FetchDiagnostic[] = []
  const pmid = rawPmid.replace(/^pmid:?\s*/i, '').replace(/\D/g, '')
  if (!/^\d+$/.test(pmid)) return { source: 'pubmed', canonical: null, diagnostics }

  const pubmed = await resolvePmid(pmid)
  if (pubmed) {
    let signals: RegistryWorkSignals | undefined
    if (pubmed.DOI) {
      const oa = await resolveDoiSafeOpenAlex(pubmed.DOI)
      signals = buildSignals(undefined, oa.openalexWork)
      return {
        source: 'pubmed',
        canonical: mergeOpenAlexSupplementalFields(pubmed, oa.item),
        signals,
        diagnostics
      }
    }
    return { source: 'pubmed', canonical: pubmed, diagnostics }
  }

  const oa = await resolvePmidSafeOpenAlex(pmid)
  if (oa.diagnostic) diagnostics.push(oa.diagnostic)
  if (oa.item) {
    return {
      source: 'openalex',
      canonical: oa.item,
      signals: buildSignals(undefined, oa.openalexWork),
      diagnostics
    }
  }

  return { source: 'pubmed', canonical: null, diagnostics }
}

function diagnosticFailureNote(diagnostics: FetchDiagnostic[]): string | undefined {
  if (diagnostics.some((d) => d.kind === 'rate_limited')) {
    return 'Rate-limited by upstream registry; retry shortly.'
  }
  if (diagnostics.some((d) => d.kind === 'timeout' || d.kind === 'transient_http')) {
    return 'Temporary network timeout or upstream error; retry shortly.'
  }
  return undefined
}

export async function resolveRegistry(item: CslItem): Promise<RegistryResolution> {
  const diagnostics: FetchDiagnostic[] = []

  if (item.DOI) {
    const doiResult = await resolveDoiAcrossRegistries(item.DOI)
    diagnostics.push(...doiResult.diagnostics)
    if (doiResult.canonical) {
      return finalizeResolution(item, doiResult.source, doiResult.canonical, doiResult.signals, diagnostics)
    }

    if (item.PMID) {
      const pmidResult = await resolvePmidAcrossRegistries(item.PMID)
      diagnostics.push(...pmidResult.diagnostics)
      if (pmidResult.canonical) {
        return finalizeResolution(item, pmidResult.source, pmidResult.canonical, pmidResult.signals, diagnostics)
      }
    }

    const titleFallback = await resolveViaTitleWaterfall(item, diagnostics)
    if (titleFallback) {
      return finalizeResolution(item, titleFallback.source, titleFallback.canonical, titleFallback.signals, diagnostics)
    }

    const netNote = diagnosticFailureNote(diagnostics)
    return {
      source: doiResult.source,
      canonical: null,
      l1: {
        status: netNote ? 'warn' : 'fail',
        reasons: [netNote ?? 'DOI could not be resolved in Crossref, OpenAlex, PubMed, or doi.org']
      },
      ...(diagnostics.length > 0 ? { diagnostics } : {})
    }
  }

  if (item.PMID) {
    const pmidResult = await resolvePmidAcrossRegistries(item.PMID)
    diagnostics.push(...pmidResult.diagnostics)
    if (pmidResult.canonical) {
      return finalizeResolution(item, pmidResult.source, pmidResult.canonical, pmidResult.signals, diagnostics)
    }

    const titleFallback = await resolveViaTitleWaterfall(item, diagnostics)
    if (titleFallback) {
      return finalizeResolution(item, titleFallback.source, titleFallback.canonical, titleFallback.signals, diagnostics)
    }

    return {
      source: pmidResult.source,
      canonical: null,
      l1: { status: 'fail', reasons: ['PMID could not be resolved in PubMed or OpenAlex'] },
      ...(diagnostics.length > 0 ? { diagnostics } : {})
    }
  }

  const pmcid =
    item.PMCID ??
    item.URL?.match(/pmc\.ncbi\.nlm\.nih\.gov\/articles\/(PMC\d+)/i)?.[1]
  if (pmcid) {
    const pmid = await pmcidToPmid(pmcid)
    if (pmid) {
      const pmidResult = await resolvePmidAcrossRegistries(pmid)
      diagnostics.push(...pmidResult.diagnostics)
      if (pmidResult.canonical) {
        return finalizeResolution(item, pmidResult.source, pmidResult.canonical, pmidResult.signals, diagnostics)
      }
    }
    return {
      source: 'pubmed',
      canonical: null,
      l1: { status: 'fail', reasons: ['PMCID could not be mapped to a resolvable PubMed record'] },
      ...(diagnostics.length > 0 ? { diagnostics } : {})
    }
  }

  const isGreyType = GREY_LIT_TYPES.has(item.type)
  if (isGreyType && !looksScholarlyDespiteGreyType(item)) {
    return {
      source: 'none',
      canonical: null,
      l1: {
        status: 'warn',
        reasons: ['Not reliably indexed (grey literature / web source). Verify manually if required by the journal.']
      }
    }
  }

  const waterfallHit = await resolveViaTitleWaterfall(item, diagnostics, { greyOnlyTier12: isGreyType })
  if (waterfallHit) {
    return finalizeResolution(item, waterfallHit.source, waterfallHit.canonical, waterfallHit.signals, diagnostics)
  }

  if (isGreyType) {
    return {
      source: 'none',
      canonical: null,
      l1: {
        status: 'warn',
        reasons: ['Not reliably indexed (grey literature / web source). Verify manually if required by the journal.']
      },
      ...(diagnostics.length > 0 ? { diagnostics } : {})
    }
  }

  const netNote = diagnosticFailureNote(diagnostics)
  return {
    source: 'crossref',
    canonical: null,
    l1: netNote
      ? { status: 'warn', reasons: [netNote] }
      : {
          status: 'insufficient_evidence',
          reason: 'No DOI/PMID and no high-confidence registry match (Crossref, PubMed, Europe PMC, DataCite, or OpenAlex)'
        },
    ...(diagnostics.length > 0 ? { diagnostics } : {})
  }
}

async function resolveViaTitleWaterfall(
  item: CslItem,
  diagnostics: FetchDiagnostic[],
  options: { greyOnlyTier12?: boolean } = {}
): Promise<{ source: RegistrySource; canonical: CslItem; signals?: RegistryWorkSignals } | null> {
  const raw = item._original?.trim()
  const title = item.title?.trim()
  const year = item.issued?.['date-parts']?.[0]?.[0]
  const authorFamily = item.author?.[0]?.family?.trim() ?? item.author?.[0]?.literal?.trim()
  const parsedQuery = [title, authorFamily, year ? String(year) : undefined].filter(Boolean).join(' ').trim()

  const promoteByDoi = async (
    candidate: CslItem,
    fallbackSource: RegistrySource,
    crWork?: CrossRefWork,
    oaWork?: OpenAlexWork
  ): Promise<{ source: RegistrySource; canonical: CslItem; signals?: RegistryWorkSignals }> => {
    if (candidate.DOI) {
      const resolved = await resolveDoiAcrossRegistries(candidate.DOI)
      diagnostics.push(...resolved.diagnostics)
      if (resolved.canonical) {
        return {
          source: resolved.source,
          canonical: {
            ...resolved.canonical,
            PMID: resolved.canonical.PMID ?? candidate.PMID,
            PMCID: resolved.canonical.PMCID ?? candidate.PMCID
          },
          signals: resolved.signals ?? buildSignals(crWork, oaWork)
        }
      }
    }
    return {
      source: fallbackSource,
      canonical: candidate,
      signals: buildSignals(crWork, oaWork)
    }
  }

  // Tier 1: Crossref FIRST (never unkeyed OpenAlex search first!)
  let primarySucceededCleanly = false
  let primaryHadRateOrNetIssue = false

  const crossrefQueries: string[] = []
  if (raw && raw.length >= 25) crossrefQueries.push(raw)
  if (parsedQuery && parsedQuery.length >= 8 && parsedQuery !== raw) crossrefQueries.push(parsedQuery)

  for (const q of crossrefQueries) {
    const cr = await searchCrossRefSafe(q, 5, { bibliographic: true })
    if (cr.diagnostic) {
      diagnostics.push(cr.diagnostic)
      if (
        cr.diagnostic.kind === 'rate_limited' ||
        cr.diagnostic.kind === 'timeout' ||
        cr.diagnostic.kind === 'transient_http'
      ) {
        primaryHadRateOrNetIssue = true
      }
    } else {
      primarySucceededCleanly = true
    }
    const best = pickBestCandidate(item, cr.items)
    if (best) {
      const matchingWork = cr.works.find((w) => w.DOI && best.DOI && cleanDoi(w.DOI).toLowerCase() === cleanDoi(best.DOI).toLowerCase())
      return promoteByDoi(best, 'crossref', matchingWork)
    }
  }

  // Tier 2: PubMed (batched esummary + unquoted fallback) & Europe PMC (free, generous limits)
  if (title && hasAsciiLetters(title)) {
    if (typeof searchPubMed === 'function') {
      const pmItems = await searchPubMed(item, 5)
      const bestPm = pickBestCandidate(item, pmItems)
      if (bestPm) {
        return promoteByDoi(bestPm, 'pubmed')
      }
    }

    const epmcQuery = parsedQuery || title
    if (epmcQuery.length >= 8) {
      const epmc = await searchEuropePmc(epmcQuery, 5)
      if (epmc.diagnostic) {
        diagnostics.push(epmc.diagnostic)
        if (
          epmc.diagnostic.kind === 'rate_limited' ||
          epmc.diagnostic.kind === 'timeout' ||
          epmc.diagnostic.kind === 'transient_http'
        ) {
          primaryHadRateOrNetIssue = true
        }
      } else {
        primarySucceededCleanly = true
      }
      const bestEpmc = pickBestCandidate(item, epmc.items)
      if (bestEpmc) {
        return promoteByDoi(bestEpmc, 'pubmed')
      }
    }
  }

  if (options.greyOnlyTier12) return null

  // Book ISBN lookup when Crossref title search had no DOI hit (e.g. university press monographs).
  if (item.ISBN) {
    const book = await resolveIsbn(item.ISBN)
    if (book && (!title || hybridTitleSimilarity(title, book.title) >= 0.55 || containmentScore(book.title ?? '', raw ?? '') >= 0.55)) {
      return { source: 'crossref', canonical: book }
    }
  }

  // Tier 3: arXiv title search (CS/AI/ML preprints & conference papers), DataCite, then OpenAlex last-resort.
  if (title && hasAsciiLetters(title) && item.type !== 'book' && typeof searchArxivByTitle === 'function') {
    const arxivItems = await searchArxivByTitle(title, authorFamily, 5)
    const bestArxiv = pickBestCandidate(item, arxivItems)
    if (bestArxiv) {
      return promoteByDoi(bestArxiv, 'datacite')
    }
  }

  if (title && (item.type === 'dataset' || item.type === 'software' || item.type === 'article' || item.type === 'report')) {
    if (typeof searchDataCite === 'function') {
      const dcItems = await searchDataCite(title, undefined, 5)
      const bestDc = pickBestCandidate(item, dcItems)
      if (bestDc) {
        return promoteByDoi(bestDc, 'datacite')
      }
    }
  }

  const oaQuery = parsedQuery || raw
  if (oaQuery && oaQuery.length >= 8) {
    const oa = await searchOpenAlexSafe(oaQuery, undefined, 10)
    // Do NOT misattribute genuinely unindexed references as "rate-limited" when primary registries
    // (Crossref / Europe PMC) succeeded cleanly and only last-resort OpenAlex search tripped its circuit breaker.
    if (oa.diagnostic && !(oa.diagnostic.kind === 'rate_limited' && primarySucceededCleanly && !primaryHadRateOrNetIssue)) {
      diagnostics.push(oa.diagnostic)
    }
    const bestOa = pickBestCandidate(item, oa.items)
    if (bestOa) {
      const matchingOa = oa.works.find((w) => bestOa.id.endsWith(w.id.replace(/^https?:\/\/openalex\.org\//, '')))
      return {
        source: 'openalex',
        canonical: bestOa,
        signals: buildSignals(undefined, matchingOa)
      }
    }
  }

  return null
}

function significantTokens(text: string): string[] {
  const norm = normalizeComparableText(text)
  if (!norm) return []
  const all = norm.split(/\s+/).filter(Boolean)
  const filtered = all.filter((t) => (ARABIC_SCRIPT_RE.test(t) ? t.length >= 2 : t.length >= 3))
  return filtered.length > 0 ? filtered : all
}

const ERRATUM_TITLE_RE =
  /^(?:erratum|corrigendum|correction|retraction|comment(?:ary)?|reply|response|letter\s+to|editorial|addendum)\b|\b(?:erratum|corrigendum|correction\s+to)\b/i

function pickBestCandidate(item: CslItem, candidates: CslItem[]): CslItem | null {
  if (candidates.length === 0) return null
  const raw = item._original?.trim() ?? ''
  const localTitle = item.title?.trim() ?? ''
  const userYear = item.issued?.['date-parts']?.[0]?.[0]
  const userAuthor = item.author?.[0]?.family?.trim() ?? item.author?.[0]?.literal?.trim()
  const normRaw = normalizeComparableText(raw)
  const localTitleTokens = significantTokens(localTitle)
  const localContainer = normalizeComparableText(item['container-title'] ?? '')
  const localIsErratum = Boolean(localTitle && ERRATUM_TITLE_RE.test(localTitle))
  const localIsPreprint = detectPreprint(item).isPreprint

  type Scored = { item: CslItem; score: number }
  const accepted: Scored[] = []

  for (const c of candidates) {
    if (!c.title?.trim()) continue
    const candTokens = significantTokens(c.title)
    if (candTokens.length === 0) continue

    const titleScore = localTitle ? titleSimilarity(localTitle, c.title) : 0
    const rawContainment = raw ? containmentScore(c.title, raw) : 0
    const localInCand =
      localTitleTokens.length >= 5 ? containmentScore(localTitle, c.title) : 0
    const dice = localTitle ? diceSimilarity(localTitle, c.title) : 0

    const cYear = c.issued?.['date-parts']?.[0]?.[0]
    const exactYear = Boolean(userYear && cYear && userYear === cYear)
    const yearMatch = Boolean(userYear && cYear && Math.abs(userYear - cYear) <= THRESHOLDS.openalex.yearSkewMax)
    const yearOk = !userYear || !cYear || yearMatch
    if (!yearOk) continue

    const candAuthor = c.author?.[0]?.family?.trim() ?? c.author?.[0]?.literal?.trim()
    const authorDirectMatch = Boolean(userAuthor && candAuthor && authorFamilyMatches(userAuthor, candAuthor))
    const authorInRaw = Boolean(
      candAuthor &&
        normalizeComparableText(candAuthor).length >= 3 &&
        normRaw.includes(normalizeComparableText(candAuthor))
    )
    const authorMatch = authorDirectMatch || authorInRaw
    const crossScript = Boolean(userAuthor && candAuthor && isCrossScriptAuthors(userAuthor, candAuthor))

    const candContainer = normalizeComparableText(c['container-title'] ?? '')
    const journalMatch = Boolean(
      candContainer &&
      ((localContainer &&
        (candContainer === localContainer ||
          (localContainer.length >= 3 && candContainer.includes(localContainer)) ||
          (candContainer.length >= 3 && localContainer.includes(candContainer)) ||
          hybridTitleSimilarity(localContainer, candContainer) >= 0.6)) ||
        (normRaw && candContainer.length >= 4 && normRaw.includes(candContainer)))
    )

    // Guard against matching a paper by a completely different author when both authors share script.
    if (userAuthor && candAuthor && !authorMatch && !crossScript) {
      if (!(titleScore >= 0.96 && yearMatch && journalMatch) && !(rawContainment >= 0.9 && candTokens.length >= 5 && yearMatch && journalMatch)) {
        continue
      }
    }

    const corroborated = authorMatch || yearMatch

    // 1. Direct parsed-title hybrid similarity match
    const parsedAccept =
      titleScore >= THRESHOLDS.openalex.titleSimilarityMin ||
      (corroborated && titleScore >= THRESHOLDS.openalex.corroboratedTitleMin)

    // 2. Whole-reference raw containment match (rescues truncated/broken parser titles & Arabic refs)
    // Guard against short encyclopedia/org titles matching inside a longer bibliography line
    // (e.g. 4-word "National Institutes of Health (NIH)" inside a 10-word cancer guideline ref).
    const minTokensForRaw = ARABIC_SCRIPT_RE.test(c.title) ? 3 : 4
    const plausibleLocalLengthGuard =
      localTitleTokens.length < 4 ||
      titleScore >= 0.55 ||
      candTokens.length >= Math.ceil(localTitleTokens.length * 0.5)
    const rawAccept =
      plausibleLocalLengthGuard &&
      candTokens.length >= minTokensForRaw &&
      ((rawContainment >= 0.72 && (corroborated || rawContainment >= 0.85)) ||
        (rawContainment >= 0.55 && authorMatch && yearOk && candTokens.length >= 4))

    // 3. Truncated local title prefix (e.g. omitted subtitle, corroborated by both author AND year)
    const truncatedAccept =
      localTitleTokens.length >= 5 &&
      localInCand >= 0.88 &&
      dice >= 0.68 &&
      authorMatch &&
      yearMatch

    // 4. Short exact Arabic/book titles (e.g. 2-word book titles) require strong similarity + year & author
    const shortTitleAccept =
      candTokens.length >= 2 &&
      candTokens.length < minTokensForRaw &&
      titleScore >= 0.92 &&
      authorMatch &&
      yearMatch

    if (parsedAccept || rawAccept || truncatedAccept || shortTitleAccept) {
      let composite =
        Math.max(titleScore, rawContainment, truncatedAccept ? dice + 0.1 : 0) +
        (authorMatch ? 0.12 : 0) +
        (exactYear ? 0.08 : yearMatch ? 0.02 : 0) +
        (journalMatch ? 0.08 : 0)
      if (!localIsErratum && ERRATUM_TITLE_RE.test(c.title)) composite -= 0.25
      if (!localIsPreprint && detectPreprint(c).isPreprint) composite -= 0.12
      accepted.push({ item: c, score: composite })
    }
  }

  accepted.sort((a, b) => b.score - a.score)
  return accepted[0]?.item ?? null
}

/** Token-overlap containment: how much of `candidateTitle`'s tokens appear inside `rawLine` (Unicode + Arabic safe). */
function containmentScore(candidateTitle: string, rawLine: string): number {
  const ct = significantTokens(candidateTitle)
  if (ct.length === 0) return 0
  const rawTokens = new Set(significantTokens(rawLine))
  if (rawTokens.size === 0) return 0
  let hits = 0
  for (const tok of ct) {
    if (rawTokens.has(tok)) hits += 1
  }
  return hits / ct.length
}

/** True when a registry title plausibly describes the bibliography line (guards wrong-DOI rows, EN + AR safe). */
export function bibliographySupportsRegistryTitle(rawLine: string, canonicalTitle?: string): boolean {
  const title = canonicalTitle?.trim()
  const raw = rawLine.trim()
  if (!title || raw.length < 20) return true
  const ct = significantTokens(title)
  if (ct.length === 0) return true
  return containmentScore(title, raw) >= 0.35
}

let mismatchIdCounter = 0

function normalizeVolume(v: string): string {
  return v.trim().replace(/^vol(?:ume)?\.?\s*/i, '').trim()
}

/** Normalize dashes, collapse `X-X`, and expand Vancouver short ranges (`1404-12` -> `1404-1412`). */
function normalizePageRange(p: string): string {
  const cleaned = p
    .trim()
    .replace(/^pp?\.?\s*/i, '')
    .replace(/[\u2013–—−]/g, '-')
    .replace(/\s*-\s*/g, '-')
    .replace(/\.$/, '')
  const m = cleaned.match(/^(\d+)-(\d+)$/)
  if (!m) return cleaned.toLowerCase()
  const [, start, end] = m
  if (start === end) return start!
  if (end!.length < start!.length) {
    return `${start}-${start!.slice(0, start!.length - end!.length)}${end}`
  }
  return `${start}-${end}`
}

function diffCslMetadata(
  userItem: CslItem,
  canonical: CslItem,
  source: RegistrySource,
  options: { includeMissingFields?: boolean; checkContainer?: boolean; checkPage?: boolean } = {}
): VerificationMismatch[] {
  const mismatches: VerificationMismatch[] = []
  const push = (field: VerificationMismatch['field'], userValue: string, canonicalValue: string) => {
    mismatches.push({
      id: `mismatch-${++mismatchIdCounter}`,
      citationId: userItem.id,
      field,
      userValue,
      canonicalValue,
      source: source === 'pubmed' ? 'pubmed' : source === 'openalex' ? 'openalex' : 'crossref'
    })
  }

  let hasTitleMismatch = false
  if (canonical.title && userItem.title && titleSimilarity(canonical.title, userItem.title) < 0.85) {
    push('title', userItem.title, canonical.title)
    hasTitleMismatch = true
  }
  const cy = canonical.issued?.['date-parts']?.[0]?.[0]
  const uy = userItem.issued?.['date-parts']?.[0]?.[0]
  if (cy && uy && cy !== uy) {
    push('year', String(uy), String(cy))
  }
  if (canonical['container-title']) {
    if (options.checkContainer && userItem['container-title']) {
      const nc = normalizeComparableText(canonical['container-title'])
      const nu = normalizeComparableText(userItem['container-title'])
      if (nc && nu && nc !== nu && !nc.includes(nu) && !nu.includes(nc)) {
        push('container-title', userItem['container-title'], canonical['container-title'])
      }
    } else if (!userItem['container-title'] && options.includeMissingFields && !hasTitleMismatch) {
      push('container-title', '(missing)', canonical['container-title'])
    }
  }
  if (!userItem.DOI && canonical.DOI && options.includeMissingFields && !hasTitleMismatch) {
    push('DOI', '(missing)', cleanDoi(canonical.DOI) || canonical.DOI)
  }
  if (canonical.volume) {
    if (userItem.volume && normalizeVolume(userItem.volume) !== normalizeVolume(canonical.volume)) {
      push('volume', userItem.volume, canonical.volume)
    } else if (!userItem.volume && options.includeMissingFields) {
      push('volume', '(missing)', canonical.volume)
    }
  }
  if (canonical.page && options.checkPage !== false) {
    if (userItem.page && normalizePageRange(canonical.page) !== normalizePageRange(userItem.page)) {
      push('page', userItem.page, canonical.page)
    } else if (!userItem.page && options.includeMissingFields) {
      push('page', '(missing)', canonical.page)
    }
  }
  return mismatches
}

export async function alignMetadata(userItem: CslItem, canonical: CslItem, source: RegistrySource): Promise<MetadataAlignment> {
  if (source === 'none') {
    return { l2: { status: 'skipped', reason: 'not_applicable' }, mismatchedFields: [] }
  }
  const mismatches = diffCslMetadata(userItem, canonical, source, {
    includeMissingFields: false,
    checkContainer: source === 'pubmed',
    checkPage: source !== 'openalex'
  })
  return mismatchesToVerdict(mismatches.map((m) => m.field))
}

/** Single network pass: L1 registry resolution + L2 metadata diff + Tasnif signals (no duplicate HTTP calls). */
export async function registryCheckOneItem(item: CslItem): Promise<{
  citationId: string
  l1: LayerVerdict
  l2: LayerVerdict
  source: RegistrySource
  mismatches: VerificationMismatch[]
  retraction?: RetractionSignal
  preprintUpgrade?: PreprintUpgradeSuggestion
  diagnostics?: FetchDiagnostic[]
}> {
  const resolution = await resolveRegistry(item)
  const citationId = item.id

  if (!resolution.canonical) {
    return {
      citationId,
      l1: resolution.l1,
      l2: { status: 'skipped', reason: 'not_applicable' },
      source: resolution.source,
      mismatches: [],
      ...(resolution.diagnostics ? { diagnostics: resolution.diagnostics } : {})
    }
  }

  const mismatches =
    resolution.source === 'crossref' ||
    resolution.source === 'pubmed' ||
    resolution.source === 'datacite' ||
    resolution.source === 'openalex'
      ? diffCslMetadata(item, resolution.canonical, resolution.source, {
          includeMissingFields: resolution.l1.status === 'pass',
          checkContainer: resolution.source === 'pubmed',
          checkPage: resolution.source !== 'openalex'
        })
      : []
  const meta = await alignMetadata(item, resolution.canonical, resolution.source)

  return {
    citationId,
    l1: resolution.l1,
    l2: meta.l2,
    source: resolution.source,
    mismatches,
    ...(resolution.retraction ? { retraction: resolution.retraction } : {}),
    ...(resolution.preprintUpgrade ? { preprintUpgrade: resolution.preprintUpgrade } : {}),
    ...(resolution.diagnostics ? { diagnostics: resolution.diagnostics } : {})
  }
}

function mismatchesToVerdict(fields: string[]): MetadataAlignment {
  const unique = Array.from(new Set(fields))
  const mismatchedFields = unique

  const hasTitle = mismatchedFields.includes('title')
  if (hasTitle) {
    return { l2: { status: 'fail', reasons: ['Title mismatch against registry record'] }, mismatchedFields }
  }

  const warnings: string[] = []
  if (mismatchedFields.includes('year')) warnings.push('Year mismatch against registry record')
  if (mismatchedFields.includes('container-title')) warnings.push('Journal mismatch against registry record')
  if (mismatchedFields.includes('volume')) warnings.push('Volume mismatch against registry record')
  if (mismatchedFields.includes('page')) warnings.push('Page mismatch against registry record')

  if (warnings.length > 0) return { l2: { status: 'warn', reasons: warnings }, mismatchedFields }
  return { l2: { status: 'pass' }, mismatchedFields }
}

function normalize(s: string): string {
  return normalizeComparableText(s)
}

function authorFamilyMatches(userFamily: string, canonicalFamily: string): boolean {
  const stripTrailingInitials = (s: string) => s.replace(/\s+[A-Z]{1,4}$/, '').trim()
  const stripPrefix = (s: string) => s.replace(/^(?:al|el|ul)[\s-]+/i, '').trim()
  const u = normalize(stripPrefix(stripTrailingInitials(userFamily)))
  const c = normalize(stripPrefix(stripTrailingInitials(canonicalFamily)))
  if (!u || !c) return false
  if (u === c) return true
  const strip = (x: string) => x.replace(/[\s-]+/g, '')
  if (strip(u) === strip(c)) return true
  const firstU = u.split(/\s+/)[0]
  const firstC = c.split(/\s+/)[0]
  if (firstU && firstC && strip(firstU) === strip(firstC)) return true
  return false
}

function titleSimilarity(a: string, b: string): number {
  return hybridTitleSimilarity(a, b)
}
