import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LuX } from 'react-icons/lu'
import { useCitationStore, type CitationStatus } from '../stores/citation-store'
import { useAppSettingsStore } from '../stores/app-settings-store'
import { useShellStore } from '../stores/shell-store'
import { requestConfirm } from '../stores/confirm-store'
import { stripHtml } from '../../engine/shared/text'
import {
  computeCitationAge,
  computeSelfCitationAndConcentration
} from '../../engine/tasnif/citation-metrics'
import { useAppCommands } from '../hooks/use-app-commands'
import { useCitationEngine } from '../hooks/use-citation-engine'
import { duplicateColors } from '../utils/duplicate-colors'
import {
  citationMatchesSearch,
  getCitationStatus,
  isGrayLitType,
  matchesOutputFilter,
  type OutputListFilter
} from '../utils/output-filters'
import {
  doiHref,
  formatRetractionExplanation,
  hasTasnifRiskFlag,
  openExternalHref,
  retractionBadgeClass,
  retractionLabelKey,
  summarizeFetchDiagnostics
} from '../utils/tasnif-ui'
import type { CslDate } from '../../engine/types'
import { authorPreviewLimits } from '../utils/author-preview'
import { bibliographyTaskMessage } from '../utils/bibliography-task-message'
import { MismatchResolutionActions, mismatchFieldLabel } from './MismatchResolutionActions'
import { SeverityIcon } from './ui/severity-icon'
import { citationRowId } from '../utils/citation-row-dom'
import { translateValidationMessage } from '../utils/validation-i18n'
import RaqimResolvePanel from './RaqimResolvePanel'

function formatAccessedForDisplay(accessed: CslDate): string {
  if (accessed.literal) return accessed.literal.trim()
  const parts = accessed['date-parts']?.[0]
  if (parts?.length) {
    const [y, m, d] = parts
    if (y != null && m != null && d != null) return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    if (y != null && m != null) return `${y}-${String(m).padStart(2, '0')}`
    if (y != null) return String(y)
  }
  if (accessed.raw) return accessed.raw
  return ''
}

function doiUrl(doi: string): string {
  const cleaned = doi
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .trim()
    .replace(/[.)\s]+$/, '')
  return `https://doi.org/${cleaned}`
}

export default function OutputPanel() {
  const { t } = useTranslation()
  const [pendingDoiId, setPendingDoiId] = useState<string | null>(null)
  const [listFilter, setListFilter] = useState<OutputListFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const raqimListFilter = useShellStore((s) => s.raqimListFilter)
  const clearRaqimListFilter = useShellStore((s) => s.clearRaqimListFilter)
  const bibliographyTask = useShellStore((s) => s.bibliographyTask)
  const bibliographyTaskDetail = useShellStore((s) => s.bibliographyTaskDetail)
  const bibliographyViewMode = useShellStore((s) => s.bibliographyViewMode)
  const formattedBibliography = useCitationStore((s) => s.formattedBibliography)
  const citations = useCitationStore((s) => s.citations)
  const selectedStyleId = useCitationStore((s) => s.selectedStyleId)
  const issues = useCitationStore((s) => s.issues)
  const verificationMismatches = useCitationStore((s) => s.verificationMismatches)
  const registryLayerByCitationId = useCitationStore((s) => s.registryLayerByCitationId)
  const citationStatuses = useCitationStore((s) => s.citationStatuses)
  const duplicateGroupByCitation = useCitationStore((s) => s.duplicateGroupByCitation)
  const predatoryByCitation = useCitationStore((s) => s.predatoryByCitation)
  const networkStatus = useCitationStore((s) => s.networkStatus)
  const deleteCitation = useCitationStore((s) => s.deleteCitation)
  const keepDuplicateCitation = useCitationStore((s) => s.keepDuplicateCitation)
  const disciplineProfile = useAppSettingsStore((s) => s.disciplineProfile)
  const manuscriptAuthors = useAppSettingsStore((s) => s.manuscriptAuthors)
  const initializeSettings = useAppSettingsStore((s) => s.initialize)
  const { findMissingDoi, applyPreprintUpgrade } = useCitationEngine()
  const { copyFormattedBibliography } = useAppCommands()

  useEffect(() => {
    void initializeSettings()
  }, [initializeSettings])

  useEffect(() => {
    setListFilter(raqimListFilter ?? 'all')
  }, [raqimListFilter])

  const onListFilterChange = (filter: OutputListFilter) => {
    setListFilter(filter)
    if (filter === 'all') {
      clearRaqimListFilter()
    } else {
      useShellStore.setState({ raqimListFilter: filter })
    }
  }

  const baseTaskMessage = bibliographyTaskMessage(bibliographyTask, t, citations.length)
  const taskMessage =
    baseTaskMessage && bibliographyTaskDetail
      ? `${baseTaskMessage} — ${bibliographyTaskDetail}`
      : baseTaskMessage
  const listBusy = bibliographyTask !== 'idle'
  const previewLines = useMemo(() => {
    const raw = stripHtml(formattedBibliography)
    if (raw) return raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    return citations.map((item, idx) => {
      const authors = (item.author ?? [])
        .map((a) => a.literal ?? [a.family, a.given].filter(Boolean).join(', '))
        .filter(Boolean)
        .join('; ')
      const year = item.issued?.['date-parts']?.[0]?.[0]
      const parts = [
        authors,
        year ? `(${year})` : '',
        item.title ?? item.id,
        item['container-title'] ?? '',
        item.DOI ? `https://doi.org/${item.DOI}` : item.URL ?? ''
      ].filter(Boolean)
      return `${idx + 1}. ${parts.join('. ')}`
    })
  }, [citations, formattedBibliography])

  const STATUS_STYLES = useMemo(
    () =>
      ({
        pending: { border: 'border-border', bg: 'bg-transparent', dot: 'bg-verdict-muted', label: '' },
        'has-issues': {
          border: 'border-s-verdict-fail',
          bg: 'bg-verdict-fail-soft/50',
          dot: 'bg-verdict-fail',
          label: t('citationUi.needsFix')
        },
        fixed: {
          border: 'border-s-verdict-pass',
          bg: 'bg-verdict-pass-soft/40',
          dot: 'bg-verdict-pass',
          label: t('citationUi.fixed')
        },
        'partially-fixed': {
          border: 'border-s-verdict-warn',
          bg: 'bg-verdict-warn-soft/50',
          dot: 'bg-verdict-warn',
          label: t('citationUi.partiallyFixed')
        }
      }) satisfies Record<CitationStatus, { border: string; bg: string; dot: string; label: string }>,
    [t]
  )

  const typeLabel = (tp: string) => t(`citationTypes.${tp}`, { defaultValue: tp })

  const filterCtx = useMemo(
    () => ({
      issues,
      citationStatuses,
      predatoryByCitation,
      duplicateGroupByCitation,
      registryLayerByCitationId
    }),
    [issues, citationStatuses, predatoryByCitation, duplicateGroupByCitation, registryLayerByCitationId]
  )

  const ageReport = useMemo(
    () => computeCitationAge(citations, { profile: disciplineProfile }),
    [citations, disciplineProfile]
  )

  const selfReport = useMemo(
    () => computeSelfCitationAndConcentration(citations, { manuscriptAuthors }),
    [citations, manuscriptAuthors]
  )

  const riskFlagCount = useMemo(
    () => citations.filter((c) => hasTasnifRiskFlag(registryLayerByCitationId[c.id])).length,
    [citations, registryLayerByCitationId]
  )

  const journalConcentrationAdvisory = useMemo(
    () => selfReport.advisories.find((a) => a.code === 'journal-concentration-high') ?? null,
    [selfReport.advisories]
  )

  const displayEntries = useMemo(
    () =>
      citations
        .map((item, index) => ({ item, index }))
        .filter(
          ({ item }) =>
            matchesOutputFilter(item, listFilter, filterCtx) &&
            citationMatchesSearch(item, searchQuery)
        ),
    [citations, listFilter, searchQuery, filterCtx]
  )

  const FILTER_OPTIONS: OutputListFilter[] =
    riskFlagCount > 0 || listFilter === 'risk'
      ? ['all', 'issues', 'risk', 'predatory', 'duplicates', 'no-doi']
      : ['all', 'issues', 'predatory', 'duplicates', 'no-doi']

  const getStatus = (citationId: string): CitationStatus =>
    getCitationStatus(citationId, citationStatuses, issues)

  const statusCounts = citations.reduce(
    (acc, c) => {
      const s = getStatus(c.id)
      acc[s] = (acc[s] ?? 0) + 1
      return acc
    },
    {} as Record<string, number>
  )

  return (
    <div className="flex h-full flex-col bg-surface-elevated">
      <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-foreground">{t('panels.output')}</h2>
        </div>
        <div className="flex shrink-0 flex-wrap items-start justify-end gap-2">
          {citations.length > 0 && (
            <div className="flex items-center gap-2 tabular-nums">
              {statusCounts.fixed > 0 && (
                <span className="flex items-center gap-1 text-xs text-verdict-pass tabular-nums">
                  <span className="h-1.5 w-1.5 rounded-full bg-verdict-pass" />
                  {statusCounts.fixed}
                </span>
              )}
              {(statusCounts['partially-fixed'] ?? 0) > 0 && (
                <span className="flex items-center gap-1 text-xs text-verdict-warn tabular-nums">
                  <span className="h-1.5 w-1.5 rounded-full bg-verdict-warn" />
                  {statusCounts['partially-fixed']}
                </span>
              )}
              {statusCounts['has-issues'] > 0 && (
                <span className="flex items-center gap-1 text-xs text-verdict-fail tabular-nums">
                  <span className="h-1.5 w-1.5 rounded-full bg-verdict-fail" />
                  {statusCounts['has-issues']}
                </span>
              )}
            </div>
          )}
          {selectedStyleId && (
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
              {selectedStyleId}
            </span>
          )}
        </div>
      </div>

      {citations.length > 0 && (
        <div className="space-y-2 border-b border-border px-4 py-2">
          <div className="flex flex-wrap items-center gap-1.5 rtl:flex-row-reverse">
            {FILTER_OPTIONS.map((key) => (
              <button
                key={key}
                type="button"
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  listFilter === key
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:bg-accent hover:text-foreground'
                }`}
                onClick={() => onListFilterChange(key)}
              >
                {t(`outputPanel.filter.${key}`)}
              </button>
            ))}
            <span className="ms-auto text-xs text-muted-foreground rtl:ms-0 rtl:me-auto">
              {t('outputPanel.filteredCount', {
                shown: displayEntries.length,
                total: citations.length
              })}
            </span>
          </div>
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('outputPanel.searchPlaceholder')}
            className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
      )}

      {citations.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-surface/60 px-4 py-1.5 text-[11px] text-muted-foreground"
          aria-label={t('tasnif.strip.ariaLabel')}
        >
          {ageReport.datedCount > 0 ? (
            <span className="tabular-nums">
              {t('tasnif.strip.within5y', { pct: ageReport.within5Years.pct })}
            </span>
          ) : (
            <span>{t('tasnif.strip.noDates')}</span>
          )}
          {ageReport.medianAge !== null ? (
            <span className="border-s border-border ps-3 tabular-nums">
              {t('tasnif.strip.medianAge', { years: ageReport.medianAge })}
            </span>
          ) : null}
          {ageReport.hijriCount > 0 ? (
            <span className="border-s border-border ps-3 tabular-nums">
              {t('tasnif.strip.hijriCount', { count: ageReport.hijriCount })}
            </span>
          ) : null}
          {selfReport.manuscriptAuthorsConfigured ? (
            <span
              className={`border-s border-border ps-3 tabular-nums ${
                selfReport.level === 'high' ? 'font-medium text-verdict-warn' : ''
              }`}
            >
              {selfReport.exactPct !== null
                ? t('tasnif.strip.selfCitePct', {
                    pct: selfReport.exactPct,
                    count: selfReport.exactCount
                  })
                : t('tasnif.strip.selfCiteCount', { count: selfReport.exactCount })}
            </span>
          ) : null}
          {journalConcentrationAdvisory && selfReport.topJournal ? (
            <span className="rounded bg-verdict-warn-soft px-1.5 py-0.5 font-medium text-verdict-warn tabular-nums">
              {t('tasnif.strip.journalConcentration', {
                journal: selfReport.topJournal.displayName,
                pct: selfReport.topJournal.sharePct ?? 0
              })}
            </span>
          ) : null}
          {riskFlagCount > 0 ? (
            <button
              type="button"
              onClick={() => onListFilterChange(listFilter === 'risk' ? 'all' : 'risk')}
              className="rounded bg-verdict-fail-soft px-1.5 py-0.5 font-medium text-verdict-fail tabular-nums hover:opacity-90"
            >
              {t('tasnif.strip.riskFlags', { count: riskFlagCount })}
            </button>
          ) : null}
          {ageReport.advisories.map((adv) => (
            <span
              key={adv.code}
              className={`rounded px-1.5 py-0.5 text-[11px] ${
                adv.severity === 'warning'
                  ? 'bg-verdict-warn-soft text-verdict-warn'
                  : 'bg-surface text-muted-foreground'
              }`}
            >
              {adv.code === 'age-general-older-10y'
                ? t('tasnif.advisories.generalOlder10y', { pct: ageReport.olderThan10Years.pct })
                : adv.code === 'age-stem-low-recent'
                  ? t('tasnif.advisories.stemLowRecent', { pct: ageReport.within5Years.pct })
                  : t('tasnif.advisories.stemHighOlder10y', { pct: ageReport.olderThan10Years.pct })}
            </span>
          ))}
        </div>
      )}

      {taskMessage ? (
        <div className="shrink-0 border-b border-border bg-muted/30" role="status" aria-live="polite">
          <p className="flex items-center gap-2 px-4 py-2 text-sm text-foreground">
            <span
              className="inline-block h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-muted-foreground/40 border-t-muted-foreground"
              aria-hidden
            />
            {taskMessage}
          </p>
          <div className="h-0.5 w-full overflow-hidden bg-muted">
            <div className="h-full w-1/3 animate-pulse bg-primary/50 motion-reduce:animate-none" />
          </div>
        </div>
      ) : null}

      <div className="relative flex-1 overflow-auto px-4 py-3" aria-busy={listBusy}>
        {citations.length === 0 ? (
          <div className="flex h-full items-center justify-center p-6">
            <div className="text-center">
              <p className="text-sm font-medium text-foreground">{t('outputPanel.emptyTitle')}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t('outputPanel.emptyHint')}</p>
            </div>
          </div>
        ) : bibliographyViewMode === 'preview' ? (
          <div className="mx-auto max-w-3xl space-y-4 rounded-xl border border-border bg-background p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  {t('bibliographyStudio.previewTitle')}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {selectedStyleId
                    ? t('toolbar.style', { id: selectedStyleId })
                    : t('bibliographyStudio.previewFallbackStyle')}
                </p>
              </div>
              <button
                type="button"
                className="rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
                onClick={() => void copyFormattedBibliography()}
              >
                {t('bibliographyStudio.copyFormatted')}
              </button>
            </div>
            <div className="font-prose space-y-3 text-sm leading-7 text-foreground">
              {previewLines.map((line, i) => (
                <p key={i} dir="auto" className="ps-6 -indent-6">
                  {line}
                </p>
              ))}
            </div>
          </div>
        ) : displayEntries.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <p className="text-sm text-muted-foreground">{t('outputPanel.emptyFilter')}</p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {displayEntries.map(({ item, index }) => {
              const status = getStatus(item.id)
              const styles = STATUS_STYLES[status]
              const itemIssues = issues.filter((i) => i.citationId === item.id)
              const itemMismatches = verificationMismatches.filter((m) => m.citationId === item.id)
              const duplicateMarker = duplicateGroupByCitation[item.id]
              const duplicateStyle = duplicateMarker ? duplicateColors(duplicateMarker.colorIndex) : null
              const predatoryFlag = predatoryByCitation[item.id]
              const registryLayer = registryLayerByCitationId[item.id]
              const retraction =
                registryLayer?.retraction && registryLayer.retraction.status !== 'none'
                  ? registryLayer.retraction
                  : null
              const preprintUpgrade = registryLayer?.preprintUpgrade ?? null
              const diagnosticChips = summarizeFetchDiagnostics(registryLayer?.diagnostics)
              const accessedLabel = item.accessed ? formatAccessedForDisplay(item.accessed) : ''
              const authorCount = item.author?.length ?? 0
              const { maxShown, etAlThreshold } = authorPreviewLimits(selectedStyleId)
              const emphasized =
                status === 'has-issues' ||
                status === 'partially-fixed' ||
                !!predatoryFlag ||
                !!retraction ||
                !!duplicateMarker ||
                itemMismatches.length > 0

              return (
                <div
                  key={`${item.id}-${index}`}
                  id={citationRowId(item.id, index)}
                  className={`py-3 transition-colors duration-300 ${
                    emphasized
                      ? `rounded-sm border-s-2 px-3 ${styles.border} ${styles.bg} ${duplicateStyle?.row ?? ''}`
                      : duplicateStyle?.row ?? ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${styles.dot}`} />
                        <p className="text-sm font-medium text-foreground leading-snug">
                          {item.title ?? t('outputPanel.untitled')}
                        </p>
                      </div>
                      <p className="mt-1 ps-4 text-xs text-muted-foreground">
                        {(item.author ?? [])
                          .slice(0, maxShown)
                          .map((a) => (a.literal ?? `${a.family ?? ''}${a.given ? ', ' + a.given : ''}`).trim())
                          .join('; ')}
                        {authorCount >= etAlThreshold && t('citationUi.etAl')}
                        {item.issued?.['date-parts']?.[0]?.[0] &&
                          ` (${item.issued['date-parts'][0][0]})`}
                      </p>
                      {item['container-title'] && (
                        <p className="mt-0.5 ps-4 text-xs italic text-muted-foreground">
                          {item['container-title']}
                          {item.volume && `, ${item.volume}`}
                          {item.issue && `(${item.issue})`}
                          {item.page && `, ${item.page}`}
                        </p>
                      )}
                      {!item['container-title'] && item.publisher && (
                        <p className="mt-0.5 ps-4 text-xs text-muted-foreground">
                          {item.publisher}
                          {item['publisher-place'] && `, ${item['publisher-place']}`}
                        </p>
                      )}
                      {item.genre && (
                        <p className="mt-0.5 ps-4 text-xs text-muted-foreground/70">[{item.genre}]</p>
                      )}
                      {item['event-title'] && (
                        <p className="mt-0.5 ps-4 text-xs italic text-muted-foreground">{item['event-title']}</p>
                      )}
                      {item.URL && (
                        <p
                          className="mt-0.5 ps-4 text-xs text-verdict-info truncate flex items-center gap-1.5"
                          title={item.URL}
                        >
                          <span className="font-medium">{t('outputPanel.labelUrl')}: </span>
                          <a
                            href={item.URL}
                            target="_blank"
                            rel="noreferrer"
                            className="underline hover:opacity-80 truncate min-w-0"
                          >
                            {item.URL}
                          </a>
                        </p>
                      )}
                      {item.DOI && (
                        <a
                          className="mt-0.5 block truncate ps-4 text-xs text-verdict-pass underline-offset-2 hover:underline"
                          href={doiUrl(item.DOI)}
                          rel="noreferrer"
                          target="_blank"
                          title={doiUrl(item.DOI)}
                        >
                          <span className="font-medium">{t('outputPanel.labelDoi')}: </span>
                          {doiUrl(item.DOI)}
                        </a>
                      )}
                      <div className="mt-1 ps-4 flex flex-wrap items-center gap-1.5">
                        {duplicateMarker && duplicateStyle && (
                          <button
                            className={`rounded px-1.5 py-0.5 text-xs font-semibold ${duplicateStyle.chip}`}
                            onClick={() => {
                              const siblingId = duplicateMarker.siblingIds[0]
                              if (siblingId) {
                                const siblingIndex = citations.findIndex((c) => c.id === siblingId)
                                const rowId =
                                  siblingIndex >= 0
                                    ? citationRowId(siblingId, siblingIndex)
                                    : citationRowId(siblingId)
                                document.getElementById(rowId)?.scrollIntoView({
                                  behavior: 'smooth',
                                  block: 'center'
                                })
                              }
                            }}
                            title={t('outputPanel.scrollDuplicateTitle')}
                            type="button"
                          >
                            {t('outputPanel.matchPercent', {
                              pct: Math.round(duplicateMarker.similarityScore * 100)
                            })}
                          </button>
                        )}
                        {predatoryFlag && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-xs font-semibold ${
                              predatoryFlag.tier === 'predatory'
                                ? 'bg-verdict-fail-soft text-verdict-fail'
                                : 'bg-verdict-warn-soft text-verdict-warn'
                            }`}
                            title={`${predatoryFlag.tier === 'predatory' ? t('predatoryPanel.tierPredatory') : t('predatoryPanel.tierSuspicious')}: ${predatoryFlag.matchedOn} — ${predatoryFlag.matchedValue}`}
                          >
                            {predatoryFlag.tier === 'predatory'
                              ? t('predatoryPanel.badgePredatory')
                              : t('predatoryPanel.badgeSuspicious')}
                          </span>
                        )}
                        {retraction && (
                          <span
                            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold ${retractionBadgeClass(retraction.status)}`}
                            title={formatRetractionExplanation(retraction, t)}
                          >
                            <span>{t(retractionLabelKey(retraction.status))}</span>
                            {retraction.noticeDoi ? (
                              <a
                                href={doiHref(retraction.noticeDoi)}
                                target="_blank"
                                rel="noreferrer"
                                dir="ltr"
                                title={formatRetractionExplanation(retraction, t)}
                                className="font-mono text-[10px] underline underline-offset-2 hover:opacity-80"
                                onClick={(e) => {
                                  const href = doiHref(retraction.noticeDoi!)
                                  if (openExternalHref(href)) {
                                    e.preventDefault()
                                  }
                                }}
                              >
                                {t('tasnif.retraction.noticeLink')}
                              </a>
                            ) : null}
                          </span>
                        )}
                        {diagnosticChips.map((chip) => (
                          <span
                            key={chip.kind}
                            className="rounded bg-surface px-1.5 py-0.5 text-[11px] text-muted-foreground"
                            title={t('tasnif.diagnostics.hint')}
                          >
                            {t(chip.labelKey)}
                          </span>
                        ))}
                        {itemMismatches.length > 0 && (
                          <span className="rounded bg-verdict-warn-soft px-1.5 py-0.5 text-xs font-semibold text-verdict-warn">
                            {t('outputPanel.registryMismatchBadge', { count: itemMismatches.length })}
                          </span>
                        )}
                        {item.DOI && (
                          <span className="rounded bg-verdict-pass-soft px-1.5 py-0.5 font-mono text-xs text-verdict-pass">
                            DOI
                          </span>
                        )}
                        {item.URL && (
                          <span className="rounded bg-verdict-info-soft px-1.5 py-0.5 font-mono text-xs text-verdict-info">
                            URL
                          </span>
                        )}
                        {!item.DOI && !item.URL && status !== 'pending' && isGrayLitType(item.type) && (
                          <span className="rounded bg-verdict-fail-soft px-1.5 py-0.5 font-mono text-xs text-verdict-fail">
                            {t('outputPanel.noLink')}
                          </span>
                        )}
                        {!item.DOI && !isGrayLitType(item.type) && status !== 'pending' && (
                          <>
                            <span className="rounded bg-verdict-fail-soft px-1.5 py-0.5 font-mono text-xs text-verdict-fail">
                              {t('outputPanel.noDoi')}
                            </span>
                            <button
                              className="rounded border border-verdict-pass/35 bg-verdict-pass-soft px-1.5 py-0.5 text-xs font-medium text-verdict-pass hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                              disabled={networkStatus !== 'online' || pendingDoiId === item.id}
                              onClick={() => {
                                setPendingDoiId(item.id)
                                void findMissingDoi(item.id).finally(() => setPendingDoiId(null))
                              }}
                              title={
                                networkStatus === 'online'
                                  ? t('outputPanel.findDoiTitleOnline')
                                  : t('outputPanel.findDoiTitleOffline')
                              }
                              type="button"
                            >
                              {pendingDoiId === item.id ? t('outputPanel.findingDoi') : t('outputPanel.findDoi')}
                            </button>
                          </>
                        )}
                        {item.volume && (
                          <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-xs text-foreground">
                            {t('outputPanel.vol', { vol: item.volume })}
                          </span>
                        )}
                        {item.version && (
                          <span className="rounded bg-accent-warm-soft px-1.5 py-0.5 font-mono text-xs text-accent-warm">
                            {t('outputPanel.versionChip', { v: item.version })}
                          </span>
                        )}
                        {item.accessed && (
                          <span
                            className="rounded bg-verdict-info-soft px-1.5 py-0.5 font-mono text-xs text-verdict-info"
                            title={accessedLabel}
                          >
                            {t('outputPanel.accessed')}
                            {accessedLabel ? `: ${accessedLabel}` : ''}
                          </span>
                        )}
                        {styles.label && (
                          <span
                            className={`text-xs font-medium ${
                              status === 'fixed'
                                ? 'text-verdict-pass'
                                : status === 'partially-fixed'
                                  ? 'text-verdict-warn'
                                  : 'text-verdict-fail'
                            }`}
                          >
                            {styles.label}
                          </span>
                        )}
                      </div>
                      {itemIssues.length > 0 && status !== 'fixed' && (
                        <div className="mt-1.5 ps-4 space-y-0.5">
                          {itemIssues.slice(0, 3).map((issue) => (
                            <p key={issue.id} className="text-xs text-muted-foreground/80">
                              <SeverityIcon severity={issue.severity} className="me-0.5 inline" />
                              {translateValidationMessage(issue.message, t)}
                            </p>
                          ))}
                          {itemIssues.length > 3 && (
                            <p className="text-xs text-muted-foreground/60">
                              {t('outputPanel.moreIssues', { count: itemIssues.length - 3 })}
                            </p>
                          )}
                        </div>
                      )}
                      {preprintUpgrade && (
                        <div className="mt-1.5 ms-4 flex flex-wrap items-center justify-between gap-2 border-s-2 border-accent-warm bg-accent-warm-soft/70 px-2.5 py-1.5 text-xs">
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-accent-warm">
                              {t('tasnif.preprint.title')}
                            </p>
                            <p className="mt-0.5 text-[11px] text-foreground/85">
                              {preprintUpgrade.publishedItem?.['container-title']
                                ? t('tasnif.preprint.foundInJournal', {
                                    journal: preprintUpgrade.publishedItem['container-title'],
                                    pct: Math.round(preprintUpgrade.confidence * 100)
                                  })
                                : t('tasnif.preprint.foundGeneric', {
                                    pct: Math.round(preprintUpgrade.confidence * 100)
                                  })}
                              {preprintUpgrade.publishedDoi ? (
                                <a
                                  href={doiHref(preprintUpgrade.publishedDoi)}
                                  target="_blank"
                                  rel="noreferrer"
                                  dir="ltr"
                                  className="ms-1.5 font-mono text-[10px] underline underline-offset-2 hover:opacity-80"
                                >
                                  {preprintUpgrade.publishedDoi}
                                </a>
                              ) : null}
                            </p>
                          </div>
                          <button
                            type="button"
                            className="shrink-0 rounded border border-accent-warm/40 bg-background px-2 py-1 text-[11px] font-medium text-accent-warm hover:bg-accent-warm-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={() => {
                              applyPreprintUpgrade(item.id)
                            }}
                          >
                            {t('tasnif.preprint.confirmApply')}
                          </button>
                        </div>
                      )}
                      {itemMismatches.length > 0 && (
                        <div className="mt-1.5 ms-4 space-y-1 border-s-2 border-verdict-warn bg-verdict-warn-soft/70 px-2.5 py-1.5">
                          {itemMismatches.map((m) => (
                            <div key={m.id} className="text-xs">
                              <p className="font-medium text-verdict-warn">
                                {mismatchFieldLabel(item, m, t)}
                              </p>
                              <p className="text-foreground/85">
                                {t('issuePanel.yours', { value: m.userValue })}
                              </p>
                              <p className="text-foreground/85">
                                {t('issuePanel.canonical', { source: m.source, value: m.canonicalValue })}
                              </p>
                              <MismatchResolutionActions
                                citation={item}
                                mismatch={m}
                                networkOnline={networkStatus === 'online'}
                              />
                            </div>
                          ))}
                        </div>
                      )}
                      <RaqimResolvePanel item={item} />
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <button
                        type="button"
                        className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title={t('outputPanel.deleteEntry')}
                        aria-label={t('outputPanel.deleteEntry')}
                        onClick={(e) => {
                          e.stopPropagation()
                          deleteCitation(item.id, index)
                        }}
                      >
                        <LuX className="h-4 w-4" aria-hidden />
                      </button>
                      <span
                        className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                          isGrayLitType(item.type)
                            ? 'bg-accent-warm-soft text-accent-warm'
                            : 'bg-secondary text-secondary-foreground'
                        }`}
                      >
                        {typeLabel(item.type)}
                      </span>
                      {duplicateMarker ? (
                        <div className="flex flex-col gap-0.5">
                          <button
                            type="button"
                            className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={(e) => {
                              e.stopPropagation()
                              void (async () => {
                                const msg =
                                  duplicateMarker.siblingIds.length > 1
                                    ? t('outputPanel.keepEntryConfirm', {
                                        count: duplicateMarker.siblingIds.length
                                      })
                                    : null
                                if (msg && !(await requestConfirm(msg))) return
                                keepDuplicateCitation(item.id, index)
                              })()
                            }}
                          >
                            {t('outputPanel.keepEntry')}
                          </button>
                          <button
                            type="button"
                            className="rounded px-1.5 py-0.5 text-[11px] text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={(e) => {
                              e.stopPropagation()
                              deleteCitation(item.id, index)
                            }}
                          >
                            {t('outputPanel.deleteEntry')}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
