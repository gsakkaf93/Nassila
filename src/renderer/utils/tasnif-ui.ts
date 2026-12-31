import type { TFunction } from 'i18next'
import type { CslItem } from '../../engine/types'
import type { FetchDiagnostic, FetchErrorKind } from '../../engine/network/http'
import type { PreprintUpgradeSuggestion, RetractionSignal, RetractionStatus } from '../../engine/tasnif'
import { cleanDoi } from '../../engine/shared/text'
import type { RegistryLayerSnapshot } from '../../engine/verifier/verify-and-apply'

export function doiHref(doi: string): string {
  const cleaned = cleanDoi(doi)
  return `https://doi.org/${cleaned}`
}

export function openExternalHref(href: string): boolean {
  const openExternal = window.api?.openExternalUrl
  if (!openExternal || !/^https?:\/\//i.test(href)) return false
  void openExternal(href).catch(() => {})
  return true
}

export function formatRetractionExplanation(retraction: RetractionSignal, t: TFunction): string {
  const parts: string[] = []
  if (retraction.noticeDate) {
    parts.push(t('tasnif.retraction.metaDate', { date: retraction.noticeDate }))
  }
  if (retraction.noticeDoi) {
    parts.push(t('tasnif.retraction.metaDoi', { doi: retraction.noticeDoi }))
  }
  const meta = parts.length > 0 ? ` (${parts.join(' — ')})` : ''
  switch (retraction.status) {
    case 'retracted':
      return t('tasnif.retraction.explainRetracted', { meta })
    case 'withdrawn':
      return t('tasnif.retraction.explainWithdrawn', { meta })
    case 'expression_of_concern':
      return t('tasnif.retraction.explainExpressionOfConcern', { meta })
    case 'correction':
      return t('tasnif.retraction.explainCorrection', { meta })
    default:
      return retraction.label ?? ''
  }
}

export function retractionBadgeClass(status: RetractionStatus): string {
  switch (status) {
    case 'retracted':
    case 'withdrawn':
      return 'bg-verdict-fail-soft text-verdict-fail'
    case 'expression_of_concern':
      return 'bg-verdict-warn-soft text-verdict-warn'
    case 'correction':
      return 'bg-verdict-info-soft text-verdict-info'
    default:
      return 'bg-surface text-muted-foreground'
  }
}

export function retractionLabelKey(status: RetractionStatus): string {
  switch (status) {
    case 'retracted':
      return 'tasnif.retraction.retracted'
    case 'withdrawn':
      return 'tasnif.retraction.withdrawn'
    case 'expression_of_concern':
      return 'tasnif.retraction.expressionOfConcern'
    case 'correction':
      return 'tasnif.retraction.correction'
    default:
      return 'tasnif.retraction.none'
  }
}

export function hasTasnifRiskFlag(snap?: RegistryLayerSnapshot | null): boolean {
  if (!snap) return false
  if (snap.retraction && snap.retraction.status !== 'none') return true
  if (snap.preprintUpgrade) return true
  return false
}

const ACTIONABLE_DIAGNOSTIC_KINDS: Record<string, string> = {
  rate_limited: 'tasnif.diagnostics.rateLimited',
  timeout: 'tasnif.diagnostics.timeout',
  transient_http: 'tasnif.diagnostics.transientHttp',
  ssrf_blocked: 'tasnif.diagnostics.ssrfBlocked',
  http_disallowed: 'tasnif.diagnostics.httpDisallowed'
}

export interface DiagnosticSummaryChip {
  kind: FetchErrorKind
  labelKey: string
  count: number
}

export function summarizeFetchDiagnostics(
  diagnostics?: FetchDiagnostic[]
): DiagnosticSummaryChip[] {
  if (!diagnostics || diagnostics.length === 0) return []
  const counts = new Map<FetchErrorKind, number>()
  for (const d of diagnostics) {
    if (!ACTIONABLE_DIAGNOSTIC_KINDS[d.kind]) continue
    counts.set(d.kind, (counts.get(d.kind) ?? 0) + 1)
  }
  return [...counts.entries()].map(([kind, count]) => ({
    kind,
    labelKey: ACTIONABLE_DIAGNOSTIC_KINDS[kind]!,
    count
  }))
}

export function parseManuscriptAuthorsInput(raw: string): string[] {
  const parts = raw.split(/[,،;\r\n]+/)
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of parts) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(trimmed)
  }
  return out
}

export function applyPreprintUpgradeToCitation(
  item: CslItem,
  suggestion: PreprintUpgradeSuggestion
): CslItem {
  const pub = suggestion.publishedItem
  const next: CslItem = { ...item }

  if (pub) {
    if (pub.DOI?.trim()) next.DOI = cleanDoi(pub.DOI)
    if (pub.URL?.trim()) next.URL = pub.URL.trim()
    if (pub['container-title']?.trim()) next['container-title'] = pub['container-title'].trim()
    if (pub.issued) next.issued = pub.issued
    if (pub.volume?.trim()) next.volume = pub.volume.trim()
    if (pub.issue?.trim()) next.issue = pub.issue.trim()
    if (pub.page?.trim()) next.page = pub.page.trim()
    if (pub.ISSN?.trim()) next.ISSN = pub.ISSN.trim()
    if (pub.publisher?.trim()) next.publisher = pub.publisher.trim()
    if (pub.type) next.type = pub.type
    if (next.type === 'article-journal') {
      delete next.genre
      delete next.version
    }
  } else {
    if (suggestion.publishedDoi?.trim()) next.DOI = cleanDoi(suggestion.publishedDoi)
    if (suggestion.publishedUrl?.trim()) next.URL = suggestion.publishedUrl.trim()
    next.type = 'article-journal'
    delete next.genre
    delete next.version
  }

  return next
}
