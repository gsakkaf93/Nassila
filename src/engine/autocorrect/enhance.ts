import type { CslItem, CslItemType, CslName } from '../types'
import { searchCrossRef, resolveDoi, resolveDoiOrgCslJson } from '../resolver/crossref'
import { searchDataCite, isDataCiteDoi, resolveDataCiteDoi } from '../resolver/datacite'
import { resolveOpenAlexDoi, searchOpenAlex } from '../resolver/openalex'
import { findDoiByTitle, resolvePmid, pmcidToPmid, resolvePubMedByDoi } from '../resolver/pubmed'
import { searchEuropePmc } from '../resolver/europepmc'
import { searchArxivByTitle } from '../resolver/arxiv'
import { resolveIsbn } from '../resolver/isbn'
import { fetchUrlMetadata, extractSiteName, extractDoiFromOxfordAcademicUrl, titleHintFromResearchGateUrl } from '../resolver/url'
import { canonicalize1101PreprintDoi, isJournalArticleUrl } from '../parser/plain-text'
import { cleanDoi, hybridTitleSimilarity, normalizeComparableText } from '../shared/text'
import type { FetchDiagnostic } from '../network/http'
import type { CorrectionLog } from './index'

const ENHANCE_CONCURRENCY = 3

function applyResolvedCandidate(
  original: CslItem,
  merged: CslItem,
  resolved: CslItem,
  log: CorrectionLog[],
  opts: {
    checkIdentity?: boolean
    forceImplausible?: boolean
    rule?: string
    titleRule?: string
    reclassifyRule?: string
    allowWebpageReclassify?: boolean
    allowChapterReclassify?: boolean
    canonicalizePreprint?: boolean
    fillDoi?: string
    fillDoiRule?: string
  } = {}
): { item: CslItem; log: CorrectionLog[] } {
  if (opts.checkIdentity && !registryIdentityCompatible(original, resolved)) {
    return { item: original, log: [] }
  }
  const replaceMetadata = opts.forceImplausible ?? metadataLooksImplausible(merged)
  const logStart = log.length
  let next = mergeFields(merged, resolved, log, { replaceImplausibleAuthors: replaceMetadata })
  if (opts.rule) relabelNewLogRules(log, logStart, opts.rule)
  if (opts.fillDoi && !next.DOI) {
    next.DOI = opts.fillDoi
    log.push({ citationId: original.id, field: 'DOI', oldValue: undefined, newValue: opts.fillDoi, rule: opts.fillDoiRule ?? opts.titleRule ?? 'meta-doi-fill' })
  }
  if (replaceMetadata && resolved.title && next.title !== resolved.title) {
    const oldTitle = next.title
    next.title = resolved.title
    log.push({ citationId: original.id, field: 'title', oldValue: oldTitle, newValue: resolved.title, rule: opts.titleRule ?? 'registry-identity-repair' })
  }
  if (opts.canonicalizePreprint && original.DOI && !isDataCiteDoi(original.DOI) && /^10\.1101\//i.test(original.DOI) && resolved.DOI) {
    if (canonicalize1101PreprintDoi(original.DOI).toLowerCase() === canonicalize1101PreprintDoi(resolved.DOI).toLowerCase() && next.DOI !== resolved.DOI) {
      log.push({ citationId: original.id, field: 'DOI', oldValue: next.DOI, newValue: resolved.DOI, rule: 'preprint-doi-canonical' })
      next = { ...next, DOI: resolved.DOI }
    }
  }
  if (opts.allowWebpageReclassify && resolved.type && resolved.type !== 'webpage') {
    next = { ...next, type: resolved.type }
    log.push({ citationId: original.id, field: 'type', oldValue: original.type, newValue: resolved.type, rule: opts.reclassifyRule ?? 'reclassify-from-doi' })
  } else if (opts.allowChapterReclassify && resolved.type === 'chapter' && original.type !== 'chapter') {
    next = { ...next, type: 'chapter' }
    log.push({ citationId: original.id, field: 'type', oldValue: original.type, newValue: 'chapter', rule: 'reclassify-book-chapter' })
  } else if (original.type === 'report' && resolved.type === 'article-journal' && resolved['container-title']) {
    next = { ...next, type: 'article-journal' }
    log.push({ citationId: original.id, field: 'type', oldValue: original.type, newValue: 'article-journal', rule: opts.reclassifyRule ?? 'reclassify-from-doi' })
  } else if (
    original.type === 'article-journal' &&
    !original['container-title'] &&
    resolved.type === 'book'
  ) {
    next = { ...next, type: 'book' }
    log.push({ citationId: original.id, field: 'type', oldValue: original.type, newValue: 'book', rule: opts.reclassifyRule ?? 'reclassify-from-doi' })
  }
  return { item: next, log }
}

export interface EnhanceProgress {
  current: number
  total: number
  currentTitle?: string
}

export interface EnhanceOptions {
  shouldAbort?: () => boolean
}

export interface EnhanceResult {
  enhanced: CslItem[]
  log: CorrectionLog[]
  diagnostics?: FetchDiagnostic[]
}

const JOURNAL_TYPES: Set<CslItemType> = new Set([
  'article-journal', 'article-magazine', 'article-newspaper'
])

const DATACITE_TYPES: Set<CslItemType> = new Set([
  'dataset', 'software', 'standard'
])

const GRAY_LIT_TYPES: Set<CslItemType> = new Set([
  'report', 'thesis', 'paper-conference', 'manuscript',
  'speech', 'broadcast', 'motion_picture', 'webpage', 'post',
  'post-weblog', 'patent', 'legislation', 'legal_case', 'bill',
  'regulation', 'map', 'personal_communication', 'document'
])

const SCHOLARLY_SEARCH_TYPES: Set<CslItemType> = new Set([
  'article-journal', 'article-magazine', 'article-newspaper',
  'article', 'review', 'chapter', 'book', 'paper-conference',
  'report', 'thesis', 'document', 'manuscript'
])

/** Multi-registry DOI resolver shared by enhance: DataCite / Crossref (+10.1101 strip) / OpenAlex singleton / PubMed / doi.org CSL-JSON. */
async function resolveDoiMultiRegistry(rawDoi: string): Promise<CslItem | null> {
  const doi = cleanDoi(rawDoi)
  if (!doi) return null

  if (isDataCiteDoi(doi)) {
    const dc = await resolveDataCiteDoi(doi)
    if (dc) return dc
  }

  const cr = await resolveDoi(doi)
  if (cr) return cr
  if (/^10\.1101\//i.test(doi)) {
    const stripped = canonicalize1101PreprintDoi(doi)
    if (stripped !== doi) {
      const crStripped = await resolveDoi(stripped)
      if (crStripped) return crStripped
    }
  }

  if (typeof resolveOpenAlexDoi === 'function') {
    const oa = await resolveOpenAlexDoi(doi)
    if (oa) return oa
  }

  if (typeof resolvePubMedByDoi === 'function') {
    const pm = await resolvePubMedByDoi(doi)
    if (pm) return pm
  }

  if (typeof resolveDoiOrgCslJson === 'function') {
    const doiOrg = await resolveDoiOrgCslJson(doi)
    if (doiOrg?.item) return doiOrg.item
  }

  return null
}

function crossrefOptsFromItem(_item: CslItem): { bibliographic: boolean } {
  // Default `bibliographic: true` so messy / whole-reference / ResearchGate queries match reliably.
  return { bibliographic: true }
}

function looksScholarlyRow(item: CslItem): boolean {
  if (item.URL && isJournalArticleUrl(item.URL)) return true
  if (item.volume && item.page) return true
  const titleLen = normalizeComparableText(item.title ?? '').length
  const hasAuthor = Boolean(item.author?.length)
  const hasYear = Boolean(item.issued?.['date-parts']?.[0]?.[0])
  return hasAuthor && hasYear && titleLen >= 12
}

export async function enhanceCitationsOnline(
  items: CslItem[],
  onProgress?: (progress: EnhanceProgress) => void,
  options?: EnhanceOptions
): Promise<EnhanceResult> {
  const total = items.length
  const enhanced: CslItem[] = new Array(total)
  const logsByIndex: CorrectionLog[][] = Array.from({ length: total }, () => [])
  const diagnostics: FetchDiagnostic[] = []
  let completed = 0
  let nextIndex = 0
  let aborted = false

  const worker = async (): Promise<void> => {
    while (true) {
      if (aborted || options?.shouldAbort?.()) {
        aborted = true
        return
      }
      const idx = nextIndex
      if (idx >= total) return
      nextIndex += 1

      const item = items[idx]!
      if (!needsEnhancement(item)) {
        enhanced[idx] = item
      } else {
        try {
          const enriched = await enhanceByType(item, diagnostics)
          if (enriched.log.length > 0) {
            enhanced[idx] = enriched.item
            logsByIndex[idx] = enriched.log
          } else {
            enhanced[idx] = item
          }
        } catch {
          enhanced[idx] = item
        }
      }

      completed += 1
      onProgress?.({ current: completed, total, currentTitle: item.title })
    }
  }

  const workerCount = Math.min(ENHANCE_CONCURRENCY, Math.max(1, total))
  await Promise.all(Array.from({ length: workerCount }, () => worker()))

  const finalEnhanced: CslItem[] = []
  const log: CorrectionLog[] = []
  for (let i = 0; i < total; i++) {
    if (enhanced[i] !== undefined) {
      finalEnhanced.push(enhanced[i]!)
      log.push(...logsByIndex[i]!)
    }
  }

  return {
    enhanced: finalEnhanced,
    log,
    ...(diagnostics.length > 0 ? { diagnostics } : {})
  }
}

function needsEnhancement(item: CslItem): boolean {
  if (
    (item.type === 'webpage' || item.type === 'post' || item.type === 'post-weblog') &&
    item.URL
  ) {
    return true
  }

  if (!item.title && !item.DOI && !item.ISBN && !item._original) return false

  if (JOURNAL_TYPES.has(item.type)) {
    return !item.DOI || !item.volume || !item.page || !item['container-title']
  }

  if (DATACITE_TYPES.has(item.type)) {
    return !item.DOI || !item.URL || !item.publisher
  }

  if (item.type === 'thesis') {
    return !item.DOI || !item.publisher || !item.URL
  }

  if (item.type === 'report') {
    return !item.DOI || !item.URL || !item.publisher
  }

  if (item.type === 'webpage' || item.type === 'post' || item.type === 'post-weblog') {
    return true
  }

  if (item.type === 'paper-conference') {
    return !item.DOI || !item['container-title'] || !item['event-title']
  }

  if (GRAY_LIT_TYPES.has(item.type)) {
    return !item.DOI || !item.URL
  }

  return !item.DOI || !item.volume || !item.page
}

async function enhanceByType(
  item: CslItem,
  diagnostics: FetchDiagnostic[]
): Promise<{ item: CslItem; log: CorrectionLog[] }> {
  const log: CorrectionLog[] = []
  let merged = { ...item }
  const pmidFromUrl = item.URL?.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/i)?.[1]
  const pmcidFromUrl =
    item.URL?.match(/pmc\.ncbi\.nlm\.nih\.gov\/articles\/(PMC\d+)/i)?.[1] ??
    item.PMCID

  if (item.DOI) {
    const resolved = await resolveDoiMultiRegistry(item.DOI)
    if (resolved) {
      const isWeb = item.type === 'webpage' || item.type === 'post' || item.type === 'post-weblog'
      return applyResolvedCandidate(item, merged, resolved, log, {
        checkIdentity: true,
        canonicalizePreprint: true,
        allowWebpageReclassify: isWeb,
        allowChapterReclassify: true,
        reclassifyRule: 'reclassify-from-doi'
      })
    }
  }

  let pmid = item.PMID ?? pmidFromUrl
  if (!pmid && pmcidFromUrl && typeof pmcidToPmid === 'function') {
    const converted = await pmcidToPmid(pmcidFromUrl)
    if (converted) pmid = converted
  }
  if (pmid) {
    const resolved = await resolvePmid(pmid)
    if (resolved) {
      const isWeb = item.type === 'webpage' || item.type === 'post' || item.type === 'post-weblog'
      return applyResolvedCandidate(item, merged, resolved, log, {
        checkIdentity: true,
        titleRule: 'pubmed-fill',
        allowWebpageReclassify: isWeb,
        reclassifyRule: 'reclassify-from-pubmed'
      })
    }
  }

  const isWebpageType = item.type === 'webpage' || item.type === 'post' || item.type === 'post-weblog'
  const looksLikeJournalHost = !!item.URL && isJournalArticleUrl(item.URL)

  if (!merged.DOI && looksLikeJournalHost && item.URL) {
    const oupDoi = typeof extractDoiFromOxfordAcademicUrl === 'function'
      ? extractDoiFromOxfordAcademicUrl(item.URL)
      : undefined
    if (oupDoi) {
      const oupResolved = await resolveDoiMultiRegistry(oupDoi)
      if (oupResolved) {
        return applyResolvedCandidate(item, merged, oupResolved, log, {
          checkIdentity: true,
          fillDoi: oupDoi,
          titleRule: 'oup-url-doi-fill',
          allowWebpageReclassify: isWebpageType,
          reclassifyRule: 'reclassify-from-oup-url-doi'
        })
      }
    }

    const meta = await fetchUrlMetadata(item.URL)
    if (meta?.DOI) {
      const resolved = await resolveDoiMultiRegistry(meta.DOI)
      if (resolved) {
        return applyResolvedCandidate(item, merged, resolved, log, {
          checkIdentity: true,
          fillDoi: meta.DOI,
          titleRule: 'meta-doi-fill',
          allowWebpageReclassify: isWebpageType,
          reclassifyRule: 'reclassify-from-meta-doi'
        })
      }
      const oldDoi = merged.DOI
      merged.DOI = meta.DOI
      if (oldDoi !== meta.DOI) {
        log.push({ citationId: item.id, field: 'DOI', oldValue: oldDoi, newValue: meta.DOI, rule: 'meta-doi-fill' })
      }
      if ((!merged.author?.length || authorsLookImplausible(merged.author, merged.title)) && meta.author?.length) {
        log.push({ citationId: item.id, field: 'author', oldValue: merged.author, newValue: meta.author, rule: 'meta-doi-fill' })
        merged.author = meta.author
      }
      if (!merged['container-title'] && meta['container-title']) merged['container-title'] = meta['container-title']
      if (!merged.issued && meta.issued) merged.issued = meta.issued
      if (!merged.volume && meta.volume) merged.volume = meta.volume
      if (!merged.issue && meta.issue) merged.issue = meta.issue
      if (!merged.page && meta.page) merged.page = meta.page
      return { item: merged, log }
    }
  }

  // DataCite first for datasets / software / standards.
  if (DATACITE_TYPES.has(item.type) && item.title) {
    const dcResults = await searchDataCite(item.title, mapTypeForDataCite(item.type), 5)
    const match = findBestMatch(item, dcResults ?? [])
    if (match) {
      merged = mergeFields(merged, match, log)
      return { item: merged, log }
    }
  }

  // Scholarly registry waterfall (Crossref FIRST -> PubMed -> Europe PMC -> OpenAlex last resort)
  // Runs for all scholarly types AND for misclassified webpage/report rows that look scholarly,
  // BEFORE hostname-only webpage fallback!
  const allowScholarlyLookup =
    SCHOLARLY_SEARCH_TYPES.has(item.type) ||
    looksLikeJournalHost ||
    (isWebpageType && looksScholarlyRow(item))

  if (allowScholarlyLookup) {
    const crQuery = buildCrossrefQuery(item)
    if (crQuery) {
      const crResults = (await searchCrossRef(crQuery, 5, crossrefOptsFromItem(item))) ?? []
      const crMatch = findBestMatch(item, crResults)
      if (crMatch) {
        return applyResolvedCandidate(item, merged, crMatch, log, {
          checkIdentity: true,
          forceImplausible: metadataLooksImplausible(merged),
          titleRule: 'crossref-fill',
          allowWebpageReclassify: isWebpageType,
          allowChapterReclassify: true,
          reclassifyRule: 'reclassify-from-crossref'
        })
      }
    }

    if (!item.DOI && item.title && /[a-z]{3,}/i.test(item.title) && item.type !== 'book') {
      const pubMedMatch = await findDoiByTitle(item)
      if (pubMedMatch) {
        return applyResolvedCandidate(item, merged, pubMedMatch, log, {
          checkIdentity: true,
          forceImplausible: metadataLooksImplausible(merged),
          rule: 'pubmed-fill',
          titleRule: 'pubmed-fill',
          allowWebpageReclassify: isWebpageType,
          reclassifyRule: 'reclassify-from-pubmed'
        })
      }

      const epmcQuery = buildSearchQuery(item) ?? item.title
      if (epmcQuery && epmcQuery.length >= 10) {
        const epmc = await searchEuropePmc(epmcQuery, 5)
        if (epmc.diagnostic) diagnostics.push(epmc.diagnostic)
        const epmcMatch = findBestMatch(item, epmc.items)
        if (epmcMatch) {
          return applyResolvedCandidate(item, merged, epmcMatch, log, {
            checkIdentity: true,
            forceImplausible: metadataLooksImplausible(merged),
            rule: 'pubmed-fill',
            titleRule: 'pubmed-fill',
            allowWebpageReclassify: isWebpageType,
            reclassifyRule: 'reclassify-from-pubmed'
          })
        }
      }

      if (typeof searchArxivByTitle === 'function') {
        const firstAuthor = item.author?.[0]?.family ?? item.author?.[0]?.literal
        const arxivResults = await searchArxivByTitle(item.title, firstAuthor, 5)
        const arxivMatch = findBestMatch(item, arxivResults)
        if (arxivMatch) {
          return applyResolvedCandidate(item, merged, arxivMatch, log, {
            checkIdentity: true,
            forceImplausible: metadataLooksImplausible(merged),
            titleRule: 'online-fill',
            allowWebpageReclassify: isWebpageType,
            reclassifyRule: 'reclassify-from-doi'
          })
        }
      }
    }

    if (item.ISBN && !item.DOI) {
      const book = await resolveIsbn(item.ISBN)
      if (book && (!item.title || hybridTitleSimilarity(item.title, book.title) >= 0.55)) {
        merged = mergeFields(merged, book, log)
        return { item: merged, log }
      }
    }
  }

  // Webpage HTML metadata extraction (excluding hostname-only fallback until after OpenAlex).
  if (isWebpageType && item.URL) {
    const webRes = await enhanceWebpage(merged, log, false)
    if (webRes) {
      return { item: webRes.item, log: webRes.log }
    }
  }

  // Last-resort OpenAlex search (circuit-breaker protected against 2026 unkeyed 429 budget).
  const openAlexQuery = buildSearchQuery(item) ?? item.title
  if (openAlexQuery && typeof searchOpenAlex === 'function') {
    const oaType = mapTypeForOpenAlex(item.type)
    const oaResults = (await searchOpenAlex(openAlexQuery, oaType, 5)) ?? []
    const match = findBestMatch(item, oaResults)
    if (match && registryIdentityCompatible(item, match)) {
      merged = mergeFields(merged, match, log)
      if (shouldReclassifyWebpageFromOpenAlex(item, match)) {
        merged = { ...merged, type: match.type }
        log.push({
          citationId: item.id,
          field: 'type',
          oldValue: item.type,
          newValue: match.type,
          rule: 'reclassify-from-openalex'
        })
      }
      return { item: merged, log }
    }
  }

  // Final fallback for webpages: hostname-only publisher fill when all registries & HTML meta missed.
  if (isWebpageType && item.URL) {
    const webpageFallbackCandidate = await enhanceWebpage(merged, log, true)
    if (webpageFallbackCandidate) return webpageFallbackCandidate
  }

  return { item, log: [] }
}

/** Crossref -> PubMed -> Europe PMC -> OpenAlex title search for bibliography rows (incl. wrong-DOI repair). */
export async function findRegistryMatchForItem(item: CslItem): Promise<CslItem | null> {
  if (!item.title?.trim() && !item._original?.trim()) return null
  const query = buildCrossrefQuery(item) ?? item.title ?? ''
  if (!query) return null

  const crResults = (await searchCrossRef(query, 5, crossrefOptsFromItem(item))) ?? []
  const crMatch = findBestMatch(item, crResults)
  if (crMatch?.DOI) return crMatch

  if (item.title && /[a-z]{3,}/i.test(item.title)) {
    const pubMedMatch = await findDoiByTitle(item)
    if (pubMedMatch?.DOI) return pubMedMatch

    const epmc = await searchEuropePmc(buildSearchQuery(item) ?? item.title, 5)
    const epmcMatch = findBestMatch(item, epmc.items)
    if (epmcMatch?.DOI) return epmcMatch
  }

  if (typeof searchOpenAlex === 'function') {
    const oaType = mapTypeForOpenAlex(item.type)
    const oaResults = (await searchOpenAlex(buildSearchQuery(item) ?? query, oaType, 5)) ?? []
    const oaMatch = findBestMatch(item, oaResults)
    if (oaMatch?.DOI) return oaMatch
  }

  return null
}

/** Replace a wrong DOI when registry search finds a better match for the row's title. */
export async function resolveDoiForTitle(
  item: CslItem
): Promise<{ item: CslItem; log: CorrectionLog[] } | null> {
  const match = await findRegistryMatchForItem(item)
  if (!match) return null
  return resolveDoiFromCandidates(item, [match])
}

/**
 * Pure core of the DOI↔title repair ("Keep my title — find correct DOI"):
 * pick the first candidate carrying a DOI that genuinely belongs to the row's
 * title, swap the DOI, and fill missing fields. Title similarity below 0.6
 * rejects registry noise; the current DOI short-circuits.
 */
export function resolveDoiFromCandidates(
  item: CslItem,
  candidates: CslItem[]
): { item: CslItem; log: CorrectionLog[] } | null {
  const match = candidates.find((candidate) => candidate.DOI?.trim())
  if (!match?.DOI) return null

  const current = item.DOI ? cleanDoi(item.DOI).toLowerCase() : ''
  const nextDoi = cleanDoi(match.DOI).toLowerCase()
  if (current && current === nextDoi) return null

  const localTitle = item.title?.trim() ?? ''
  const matchTitle = match.title?.trim() ?? ''
  if (localTitle && matchTitle && hybridTitleSimilarity(localTitle, matchTitle) < 0.6) {
    return null
  }

  const log: CorrectionLog[] = [
    {
      citationId: item.id,
      field: 'DOI',
      oldValue: item.DOI,
      newValue: match.DOI,
      rule: 'doi-title-resolve'
    }
  ]

  let merged: CslItem = {
    ...item,
    DOI: match.DOI,
    URL: match.URL ?? item.URL ?? `https://doi.org/${match.DOI}`
  }
  merged = mergeFields(merged, match, log)

  return { item: merged, log }
}

function isPlaceholderTitle(title?: string): boolean {
  const t = title?.trim()
  if (!t) return true
  return t === '()' || t === '(?)' || t === '—' || t === '-'
}

async function enhanceWebpage(
  item: CslItem,
  log: CorrectionLog[],
  allowHostnameFallback: boolean
): Promise<{ item: CslItem; log: CorrectionLog[] } | null> {
  if (!item.URL) return null

  let merged = { ...item }
  let changed = false

  if (!allowHostnameFallback) {
    const meta = await fetchUrlMetadata(item.URL)
    if (meta) {
      if (isPlaceholderTitle(merged.title) && meta.title) {
        const oldTitle = merged.title
        merged.title = meta.title
        log.push({
          citationId: item.id,
          field: 'title',
          oldValue: oldTitle,
          newValue: meta.title,
          rule: 'url-meta-fill'
        })
        changed = true
      }
      if (
        (!merged.author?.length || authorsLookImplausible(merged.author, merged.title)) &&
        meta.author?.length
      ) {
        const oldAuthors = merged.author
        merged.author = meta.author
        log.push({
          citationId: item.id,
          field: 'author',
          oldValue: oldAuthors,
          newValue: meta.author,
          rule: 'url-meta-fill'
        })
        changed = true
      }

      if (!merged['container-title'] && meta['container-title']) {
        merged['container-title'] = meta['container-title']
        log.push({ citationId: item.id, field: 'container-title', oldValue: undefined, newValue: meta['container-title'], rule: 'url-meta-fill' })
        changed = true
      }

      if (!merged.publisher && meta.publisher) {
        merged.publisher = meta.publisher
        log.push({ citationId: item.id, field: 'publisher', oldValue: undefined, newValue: meta.publisher, rule: 'url-meta-fill' })
        changed = true
      }

      if (!merged.issued && meta.issued) {
        merged.issued = meta.issued
        log.push({ citationId: item.id, field: 'issued', oldValue: undefined, newValue: meta.issued, rule: 'url-meta-fill' })
        changed = true
      }

      if (!merged.abstract && meta.abstract) {
        merged.abstract = meta.abstract
        log.push({ citationId: item.id, field: 'abstract', oldValue: undefined, newValue: meta.abstract, rule: 'url-meta-fill' })
        changed = true
      }

      if (!merged.DOI && meta.DOI) {
        merged.DOI = meta.DOI
        log.push({ citationId: item.id, field: 'DOI', oldValue: undefined, newValue: meta.DOI, rule: 'url-meta-fill' })
        changed = true

        const resolvedItem = await resolveDoiMultiRegistry(meta.DOI)
        if (resolvedItem) {
          merged = mergeFields(merged, resolvedItem, log)
          if (resolvedItem.type && resolvedItem.type !== 'webpage') {
            merged.type = resolvedItem.type
            log.push({ citationId: item.id, field: 'type', oldValue: 'webpage', newValue: resolvedItem.type, rule: 'reclassify-from-doi' })
          }
          return { item: merged, log }
        }
      }

      if (meta.volume) { merged.volume = meta.volume; changed = true }
      if (meta.issue) { merged.issue = meta.issue; changed = true }
      if (meta.page) { merged.page = meta.page; changed = true }
    }
    return changed ? { item: merged, log } : null
  }

  if (!merged['container-title'] && !merged.publisher && item.URL) {
    const siteName = extractSiteName(item.URL)
    if (siteName) {
      merged.publisher = siteName
      log.push({ citationId: item.id, field: 'publisher', oldValue: undefined, newValue: siteName, rule: 'hostname-fallback' })
      changed = true
    }
  }

  return changed ? { item: merged, log } : null
}

function mapTypeForDataCite(type: CslItemType): string | undefined {
  const map: Partial<Record<CslItemType, string>> = {
    dataset: 'Dataset',
    software: 'Software',
    report: 'Text',
    thesis: 'Dissertation',
    standard: 'Standard'
  }
  return map[type]
}

function mapTypeForOpenAlex(type: CslItemType): string | undefined {
  const map: Partial<Record<CslItemType, string>> = {
    'article-journal': 'article',
    thesis: 'dissertation',
    report: 'report',
    'paper-conference': 'proceedings-article',
    dataset: 'dataset',
    book: 'book',
    chapter: 'book-chapter',
    review: 'review'
  }
  return map[type]
}

function shouldReclassifyWebpageFromOpenAlex(local: CslItem, match: CslItem): boolean {
  const fromWeb = local.type === 'webpage' || local.type === 'post' || local.type === 'post-weblog'
  if (!fromWeb) return false
  if (match.type === 'webpage' || match.type === 'post' || match.type === 'post-weblog') {
    return false
  }
  return Boolean(
    match.DOI ||
    match.ISSN ||
    (match.volume && (match['container-title'] || match.publisher))
  )
}

function authorsLookImplausible(authors?: CslName[], title?: string): boolean {
  if (!authors?.length) return false
  const titleLower = (title ?? '').toLowerCase()
  for (const a of authors) {
    const given = (a.given ?? '').toLowerCase()
    const family = (a.family ?? '').toLowerCase()
    if (given.length > 35) return true
    if (/\b(study|injury|review|analysis|cohort|disease|factors|mechanisms|identification|prognostic)\b/.test(given)) {
      return true
    }
    if (family && titleLower.includes(family) && /\b(incidence|mechanisms|factors|injury)\b/.test(family)) {
      return true
    }
  }
  return false
}

function titleLooksImplausible(title?: string): boolean {
  const t = title?.trim()
  if (!t || isPlaceholderTitle(t)) return true
  if (t.length < 8) return true
  if (/^(?:[A-Z]\.?\s*){1,4},?\s*(?:et\s+al\.?)?$/i.test(t)) return true
  if (/^[A-Z]\.,?\s*et\s+al\.?$/i.test(t)) return true
  return false
}

function metadataLooksImplausible(item: CslItem): boolean {
  return titleLooksImplausible(item.title) || authorsLookImplausible(item.author, item.title)
}

/**
 * Registry metadata may fill a row only when it still describes the same work.
 * Implausible parser output is repairable; plausible conflicting titles stay manual-only.
 */
function registryIdentityCompatible(local: CslItem, canonical: CslItem): boolean {
  if (!local.title?.trim() || !canonical.title?.trim()) return true
  if (titleLooksImplausible(local.title)) return true
  if (
    authorsLookImplausible(local.author, local.title) &&
    local.title.trim().split(/\s+/).length <= 4
  ) {
    return true
  }
  return hybridTitleSimilarity(local.title, canonical.title) >= 0.45
}

/** Fill only EMPTY local fields from the online record — never overwrites populated values. */
export function mergeFields(
  local: CslItem,
  online: CslItem,
  log: CorrectionLog[],
  options?: { replaceImplausibleAuthors?: boolean }
): CslItem {
  const merged = { ...local }
  const replaceAuthors =
    options?.replaceImplausibleAuthors === true &&
    authorsLookImplausible(local.author, local.title)

  const standardFields: (keyof CslItem)[] = [
    'DOI', 'volume', 'issue', 'page', 'container-title',
    'ISSN', 'publisher', 'URL', 'abstract'
  ]

  const grayLitFields: (keyof CslItem)[] = [
    'publisher-place', 'genre', 'version', 'event-title',
    'collection-title', 'edition', 'PMID', 'PMCID'
  ]

  const allFields = [...standardFields, ...grayLitFields]

  for (const field of allFields) {
    if (!merged[field] && online[field]) {
      (merged as Record<string, unknown>)[field] = online[field] as unknown
      log.push({
        citationId: local.id,
        field: String(field),
        oldValue: undefined,
        newValue: online[field],
        rule: 'online-fill'
      })
    }
  }

  if (!merged.issued && online.issued) {
    merged.issued = online.issued
    log.push({
      citationId: local.id,
      field: 'issued',
      oldValue: undefined,
      newValue: online.issued,
      rule: 'online-fill'
    })
  }

  if ((replaceAuthors || !merged.author?.length) && online.author?.length) {
    const oldAuthors = merged.author
    merged.author = online.author
    log.push({
      citationId: local.id,
      field: 'author',
      oldValue: replaceAuthors ? oldAuthors : undefined,
      newValue: online.author,
      rule: replaceAuthors ? 'pubmed-fill' : 'online-fill'
    })
  }

  return merged
}

function relabelNewLogRules(log: CorrectionLog[], startIndex: number, rule: string): void {
  for (let i = startIndex; i < log.length; i++) {
    log[i] = { ...log[i]!, rule }
  }
}

function buildCrossrefQuery(item: CslItem): string | null {
  const original = item._original?.trim()
  if (
    original &&
    original.length >= 25 &&
    (titleLooksImplausible(item.title) || !item.title || item.title.trim().length < 18)
  ) {
    return original.slice(0, 320)
  }
  return buildSearchQuery(item) ?? (original && original.length >= 20 ? original.slice(0, 320) : null)
}

function buildSearchQuery(item: CslItem): string | null {
  const parts: string[] = []

  const rgHint = item.URL && typeof titleHintFromResearchGateUrl === 'function'
    ? titleHintFromResearchGateUrl(item.URL)
    : undefined
  if (rgHint && rgHint.length >= 12) {
    parts.push(rgHint.substring(0, 220))
  } else if (item.title && !titleLooksImplausible(item.title)) {
    parts.push(item.title.substring(0, 160))
  } else if (item._original && item._original.trim().length >= 20) {
    return item._original.trim().substring(0, 300)
  } else if (item.title) {
    parts.push(item.title.substring(0, 160))
  } else if (item.URL) {
    const site = extractSiteName(item.URL)
    if (site) parts.push(site)
  }

  if (item.author?.length) {
    const firstAuthor = item.author[0]!
    const name = firstAuthor.family ?? firstAuthor.literal ?? ''
    if (name) parts.push(name)
  }

  if (item.issued?.['date-parts']?.[0]?.[0]) {
    parts.push(String(item.issued['date-parts'][0][0]))
  }

  return parts.length > 0 ? parts.join(' ') : null
}

const ARABIC_SCRIPT_RE = /\p{Script=Arabic}/u
const LATIN_SCRIPT_RE = /[a-z]/i
const ARABIC_STOPWORDS = new Set(['في', 'من', 'عن', 'علي', 'الي', 'مع', 'او', 'ان', 'ما', 'لا'])
const ERRATUM_OR_COMMENT_TITLE_RE =
  /^(?:erratum|corrigendum|correction|retraction|comment(?:ary)?|reply|response|letter\s+to|editorial|addendum)\b|\b(?:erratum|corrigendum|correction\s+to)\b/i
const PREPRINT_DOI_PREFIX_RE =
  /^(?:10\.48550\/arxiv\.|10\.21203\/|10\.2139\/ssrn\.|10\.31234\/|10\.31219\/|10\.26434\/)/i
const CSHL_JOURNAL_SUFFIX_RE =
  /^10\.1101\/(?:gr|gad|cshperspect|cshprotocols|cshsymp|rnajournal|lm|pdb)\./i

function isErratumOrCommentary(item: CslItem): boolean {
  const t = item.title?.trim() ?? ''
  return Boolean(t && ERRATUM_OR_COMMENT_TITLE_RE.test(t))
}

function isPreprintItem(item: CslItem): boolean {
  if (item.genre?.toLowerCase().trim() === 'preprint') return true
  const doi = item.DOI ? cleanDoi(item.DOI).toLowerCase() : ''
  if (!doi) return false
  if (doi.startsWith('10.1101/') && !CSHL_JOURNAL_SUFFIX_RE.test(doi)) return true
  return PREPRINT_DOI_PREFIX_RE.test(doi)
}

function journalAbbrevMatches(abbrev: string, full: string): boolean {
  const aTokens = abbrev.split(/\s+/).filter((t) => t.length >= 2)
  const fTokens = full.split(/\s+/).filter((t) => t.length >= 2)
  if (aTokens.length === 0 || fTokens.length === 0) return false
  // Acronym check (e.g. `jama` -> `journal american medical association`, `bmj` -> `british medical journal`).
  if (aTokens.length === 1 && aTokens[0]!.length >= 3 && aTokens[0]!.length <= 6) {
    const initials = fTokens
      .filter((t) => t !== 'of' && t !== 'the' && t !== 'and' && t !== 'in' && t !== 'for')
      .map((t) => t[0])
      .join('')
    if (initials === aTokens[0]) return true
  }
  if (aTokens.length < 2) return false
  let matched = 0
  for (const at of aTokens) {
    if (fTokens.some((ft) => ft.startsWith(at) || at.startsWith(ft))) matched += 1
  }
  return matched / aTokens.length >= 0.75
}

function journalContainerMatches(local: CslItem, candidate: CslItem): boolean {
  const candContainer = normalizeComparableText(candidate['container-title'] ?? '')
  if (!candContainer) return false

  const localContainer = normalizeComparableText(local['container-title'] ?? '')
  if (localContainer) {
    if (candContainer === localContainer) return true
    if (localContainer.length >= 3 && candContainer.includes(localContainer)) return true
    if (candContainer.length >= 3 && localContainer.includes(candContainer)) return true
    if (hybridTitleSimilarity(localContainer, candContainer) >= 0.6) return true
    if (journalAbbrevMatches(localContainer, candContainer) || journalAbbrevMatches(candContainer, localContainer)) {
      return true
    }
  }

  const normRaw = normalizeComparableText(local._original ?? '')
  if (normRaw && candContainer.length >= 4) {
    if (normRaw.includes(candContainer)) return true
    const candTokens = candContainer.split(/\s+/).filter((t) => t.length >= 3)
    if (candTokens.length >= 2) {
      const rawSet = new Set(normRaw.split(/\s+/))
      const hits = candTokens.filter((t) => rawSet.has(t)).length
      if (hits / candTokens.length >= 0.75) return true
    }
  }

  return false
}

function significantTitleTokens(text: string): string[] {
  const norm = normalizeComparableText(text)
  if (!norm) return []
  return norm
    .split(/\s+/)
    .filter((w) => (ARABIC_SCRIPT_RE.test(w) ? w.length >= 2 && !ARABIC_STOPWORDS.has(w) : w.length >= 3))
}

function candidateTitleContainedInRaw(candidateTitle: string, rawLine: string): number {
  const ct = significantTitleTokens(candidateTitle)
  const minTokens = ARABIC_SCRIPT_RE.test(candidateTitle) ? 3 : 4
  if (ct.length < minTokens) return 0
  const rawSet = new Set(significantTitleTokens(rawLine))
  if (rawSet.size === 0) return 0
  let hits = 0
  for (const tok of ct) if (rawSet.has(tok)) hits += 1
  return hits / ct.length
}

function isCrossScriptName(a: string, b: string): boolean {
  const aAr = ARABIC_SCRIPT_RE.test(a)
  const bAr = ARABIC_SCRIPT_RE.test(b)
  const aLat = LATIN_SCRIPT_RE.test(a)
  const bLat = LATIN_SCRIPT_RE.test(b)
  return (aAr && bLat && !bAr) || (bAr && aLat && !aAr)
}

function authorFamiliesMatch(localFamily: string, candidateFamily: string): boolean {
  const stripPrefix = (s: string) => s.replace(/^(?:al|el|ul)[\s-]+/i, '').trim()
  const a = normalizeComparableText(stripPrefix(localFamily))
  const b = normalizeComparableText(stripPrefix(candidateFamily))
  if (!a || !b) return false
  if (a === b) return true
  const compactA = a.replace(/[\s-]+/g, '')
  const compactB = b.replace(/[\s-]+/g, '')
  if (compactA === compactB) return true
  const firstA = a.split(/\s+/)[0]
  const firstB = b.split(/\s+/)[0]
  if (firstA && firstB && firstA.length >= 3 && firstA === firstB) return true
  return false
}

function authorTokenInRaw(candidateFamily: string, rawTokens: Set<string>): boolean {
  const norm = normalizeComparableText(candidateFamily.replace(/^(?:al|el|ul)[\s-]+/i, '').trim())
  if (norm.length < 3) return false
  const parts = norm.split(/\s+/).filter((p) => p.length >= 3)
  return parts.length > 0 && parts.every((p) => rawTokens.has(p))
}

function findBestMatch(local: CslItem, candidates: CslItem[]): CslItem | null {
  if (candidates.length === 0) return null

  const localTitle = local.title?.trim() ?? ''
  const rawOriginal = local._original?.trim() ?? ''
  if (!localTitle && !rawOriginal) return null

  const localFamilyRaw = local.author?.find((a) => a.family || a.literal)?.family ?? local.author?.[0]?.literal ?? ''
  const localFamily = normalizeComparableText(localFamilyRaw)
  const localYear = local.issued?.['date-parts']?.[0]?.[0]
  const rawTokenSet = new Set(normalizeComparableText(rawOriginal).split(/\s+/).filter(Boolean))
  const localTitleTokens = significantTitleTokens(localTitle)
  const localIsErratum = isErratumOrCommentary(local)
  const localIsPreprint = isPreprintItem(local)

  let bestMatch: CslItem | null = null
  let bestComposite = -Infinity

  for (const candidate of candidates) {
    const candidateTitle = candidate.title?.trim() ?? ''
    if (!candidateTitle) continue

    const simScore = localTitle ? hybridTitleSimilarity(localTitle, candidateTitle) : 0
    const rawScore = rawOriginal ? candidateTitleContainedInRaw(candidateTitle, rawOriginal) : 0
    const score = Math.max(simScore, rawScore)

    const candidateFamilyRaw =
      candidate.author?.find((a) => a.family || a.literal)?.family ?? candidate.author?.[0]?.literal ?? ''
    const candidateFamily = normalizeComparableText(candidateFamilyRaw)
    const candidateYear = candidate.issued?.['date-parts']?.[0]?.[0]

    if (localYear && candidateYear && Math.abs(localYear - candidateYear) > 1) continue
    const exactYear = Boolean(localYear && candidateYear && localYear === candidateYear)
    const yearMatches = Boolean(localYear && candidateYear && Math.abs(localYear - candidateYear) <= 1)

    const familyMatches = Boolean(
      candidateFamily &&
      ((localFamily && authorFamiliesMatch(localFamilyRaw, candidateFamilyRaw)) ||
        (rawOriginal && authorTokenInRaw(candidateFamilyRaw, rawTokenSet)))
    )
    const crossScript = Boolean(localFamily && candidateFamily && isCrossScriptName(localFamilyRaw, candidateFamilyRaw))
    const journalMatches = journalContainerMatches(local, candidate)

    // Guard against merging a same-title/same-year paper by a different author unless journal ALSO matches.
    if (localFamily && candidateFamily && !familyMatches && !crossScript) {
      if (!(simScore >= 0.96 && yearMatches && journalMatches)) continue
    }

    // Short generic titles (<=3 substantive tokens, e.g. "Acute kidney injury") require author or journal corroboration.
    if (localTitleTokens.length > 0 && localTitleTokens.length <= 3 && !familyMatches && !journalMatches) {
      continue
    }

    const minScore =
      familyMatches && yearMatches
        ? 0.65
        : familyMatches || yearMatches || journalMatches
          ? 0.75
          : 0.88
    if (score < minScore) continue

    let composite = score
    if (familyMatches) composite += 0.14
    if (exactYear) composite += 0.08
    else if (yearMatches) composite += 0.02
    if (journalMatches) composite += 0.1
    if (!localIsErratum && isErratumOrCommentary(candidate)) composite -= 0.25
    if (!localIsPreprint && isPreprintItem(candidate)) composite -= 0.12

    if (composite > bestComposite) {
      bestComposite = composite
      bestMatch = candidate
    }
  }

  return bestMatch
}
