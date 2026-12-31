import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  buildQualityLedgerEntry,
  buildSharhLiteSummary,
  buildSubmissionIntegrityBundle,
  evaluateSubmissionPreflight
} from '../../../engine/manuscript/sharh-lite'
import type { AuditReport } from '../../../engine/manuscript/types'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { buildFindingExplanation, buildSharhHeadline } from '../../utils/sharh-copy'
import { pushToast } from '../../lib/notify'

type Props = {
  report: AuditReport | null
}

export default function SharhLitePanel({ report }: Props) {
  const { t } = useTranslation()
  const disciplineProfile = useAppSettingsStore((s) => s.disciplineProfile)
  const manuscriptAuthors = useAppSettingsStore((s) => s.manuscriptAuthors)
  const sharhOptions = useMemo(
    () => ({ disciplineProfile, manuscriptAuthors }),
    [disciplineProfile, manuscriptAuthors]
  )
  const summary = useMemo(
    () => (report ? buildSharhLiteSummary(report, sharhOptions) : null),
    [report, sharhOptions]
  )
  const tasnif = summary?.tasnifSummary ?? null
  const preflight = useMemo(() => evaluateSubmissionPreflight(report), [report])
  const headline = useMemo(
    () => (summary ? buildSharhHeadline(t, summary) : null),
    [summary, t]
  )

  if (!report || !summary) {
    return (
      <p className="px-4 py-2 text-xs text-muted-foreground">{t('sharhLite.empty')}</p>
    )
  }

  const exportDiagnostic = async () => {
    if (!window.api) return
    const about = await window.api.getAppAbout().catch(() => ({ version: report.appVersion }))
    const entry = buildQualityLedgerEntry(
      report,
      about.version || report.appVersion,
      undefined,
      sharhOptions
    )
    const path = await window.api.saveFileDialog({
      defaultPath: 'nassila-diagnostic.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (!path) return
    await window.api.writeFile(path, `${JSON.stringify(entry, null, 2)}\n`)
    pushToast('success', t('sharhLite.diagnosticExported'))
  }

  const exportSubmissionBundle = async () => {
    if (!window.api) return
    const about = await window.api.getAppAbout().catch(() => ({ version: report.appVersion }))
    const bundle = buildSubmissionIntegrityBundle(
      report,
      about.version || report.appVersion,
      undefined,
      sharhOptions
    )
    const path = await window.api.saveFileDialog({
      defaultPath: 'nassila-submission-integrity.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (!path) return
    await window.api.writeFile(path, `${JSON.stringify(bundle, null, 2)}\n`)
    pushToast('success', t('sharhLite.submissionBundleExported'))
  }

  return (
    <section className="border-t border-border bg-surface/40 px-4 py-3 text-sm" aria-label={t('sharhLite.title')}>
      <h3 className="text-sm font-semibold">{t('sharhLite.title')}</h3>
      <p className="mt-1 text-xs text-muted-foreground">{t('sharhLite.subtitle')}</p>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">{t('sharhLite.supported')}</dt>
          <dd className="font-medium tabular-nums">{summary.supported}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('sharhLite.weak')}</dt>
          <dd className="font-medium tabular-nums">{summary.weak}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('sharhLite.contradicted')}</dt>
          <dd className="font-medium tabular-nums">{summary.contradicted}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('sharhLite.notInSource')}</dt>
          <dd className="font-medium tabular-nums">{summary.notInSource}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('sharhLite.unmapped')}</dt>
          <dd className="font-medium tabular-nums">{summary.unmappedCitations}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('sharhLite.invalidQuotes')}</dt>
          <dd className="font-medium tabular-nums">{summary.invalidQuotes}</dd>
        </div>
      </dl>

      {headline ? (
        <p className="mt-3 text-xs leading-relaxed text-foreground">{headline}</p>
      ) : null}

      {tasnif ? (
        <div className="mt-3 border-t border-border/80 pt-3">
          <h4 className="text-xs font-semibold">{t('tasnif.sharh.title')}</h4>
          <dl className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
            <div>
              <dt className="text-muted-foreground">{t('tasnif.sharh.within5y')}</dt>
              <dd className="font-medium tabular-nums">
                {tasnif.citationAge.datedCount > 0 ? `${tasnif.citationAge.within5Years.pct}%` : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t('tasnif.sharh.medianAge')}</dt>
              <dd className="font-medium tabular-nums">
                {tasnif.citationAge.medianAge !== null ? tasnif.citationAge.medianAge : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t('tasnif.sharh.retracted')}</dt>
              <dd
                className={`font-medium tabular-nums ${
                  tasnif.retractedCount + tasnif.withdrawnCount > 0 ? 'text-verdict-fail' : ''
                }`}
              >
                {tasnif.retractedCount + tasnif.withdrawnCount}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t('tasnif.sharh.preprintUpgrades')}</dt>
              <dd className="font-medium tabular-nums">{tasnif.preprintUpgradeCount}</dd>
            </div>
          </dl>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            {tasnif.citationAge.hijriCount > 0 ? (
              <span className="tabular-nums">
                {t('tasnif.strip.hijriCount', { count: tasnif.citationAge.hijriCount })}
              </span>
            ) : null}
            {tasnif.selfCitation.manuscriptAuthorsConfigured ? (
              <span className="tabular-nums">
                {tasnif.selfCitation.exactPct !== null
                  ? t('tasnif.strip.selfCitePct', {
                      pct: tasnif.selfCitation.exactPct,
                      count: tasnif.selfCitation.exactCount
                    })
                  : t('tasnif.strip.selfCiteCount', { count: tasnif.selfCitation.exactCount })}
              </span>
            ) : null}
            {tasnif.selfCitation.advisories
              .filter((a) => a.code === 'journal-concentration-high')
              .map(() =>
                tasnif.selfCitation.topJournal ? (
                  <span key="journal-conc" className="text-verdict-warn tabular-nums">
                    {t('tasnif.strip.journalConcentration', {
                      journal: tasnif.selfCitation.topJournal.displayName,
                      pct: tasnif.selfCitation.topJournal.sharePct ?? 0
                    })}
                  </span>
                ) : null
              )}
          </div>
          {tasnif.citationAge.advisories.length > 0 ? (
            <ul className="mt-1 list-inside list-disc text-[11px] text-muted-foreground">
              {tasnif.citationAge.advisories.map((adv) => (
                <li
                  key={adv.code}
                  className={adv.severity === 'warning' ? 'text-verdict-warn' : undefined}
                >
                  {adv.code === 'age-general-older-10y'
                    ? t('tasnif.advisories.generalOlder10y', {
                        pct: tasnif.citationAge.olderThan10Years.pct
                      })
                    : adv.code === 'age-stem-low-recent'
                      ? t('tasnif.advisories.stemLowRecent', {
                          pct: tasnif.citationAge.within5Years.pct
                        })
                      : t('tasnif.advisories.stemHighOlder10y', {
                          pct: tasnif.citationAge.olderThan10Years.pct
                        })}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="mt-3 space-y-1">
        <h4 className="text-xs font-semibold">{t('sharhLite.preflight')}</h4>
        {preflight.ok ? (
          <p className="text-xs text-verdict-pass">{t('sharhLite.preflightOk')}</p>
        ) : (
          <ul className="list-inside list-disc text-xs text-verdict-fail">
            {preflight.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        )}
        {preflight.warnings.length > 0 ? (
          <ul className="list-inside list-disc text-xs text-verdict-warn">
            {preflight.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        ) : null}
        {preflight.mappingCoverage !== undefined ? (
          <p className="text-xs text-muted-foreground">
            {t('sharhLite.mappingCoverage', {
              percent: Math.round(preflight.mappingCoverage * 100)
            })}
          </p>
        ) : null}
        {report.citationMapping ? (
          <p className="text-xs text-muted-foreground">
            {t('sharhLite.mappingBreakdown', {
              matched: report.citationMapping.matched,
              ambiguous: report.citationMapping.ambiguous,
              unmatched: report.citationMapping.unmatched
            })}
          </p>
        ) : null}
        {report.manuscript?.pageProvenance && report.manuscript.pageProvenance.pageCount > 0 ? (
          <p className="text-xs text-muted-foreground tabular-nums">
            {report.manuscript.pageProvenance.ocrPages > 0
              ? t('loop.provenance.manuscriptPagesOcr', {
                  total: report.manuscript.pageProvenance.pageCount,
                  ocr: report.manuscript.pageProvenance.ocrPages
                })
              : t('loop.provenance.manuscriptPagesDigital', {
                  total: report.manuscript.pageProvenance.pageCount
                })}
            {report.manuscript.pageProvenance.lowConfidencePages.length > 0
              ? ` (${t('loop.provenance.lowConfidenceTooltip', {
                  pages: report.manuscript.pageProvenance.lowConfidencePages.join(', ')
                })})`
              : ''}
          </p>
        ) : null}
        {summary.bibliographyDedupe &&
        (summary.bibliographyDedupe.mergedPairs > 0 ||
          summary.bibliographyDedupe.ambiguousCount > 0) ? (
          <p className="text-xs text-muted-foreground">
            {t('sharhLite.dedupeSummary', {
              merged: summary.bibliographyDedupe.mergedPairs,
              ambiguous: summary.bibliographyDedupe.ambiguousCount
            })}
          </p>
        ) : null}
      </div>

      <div className="mt-3 space-y-1">
        <h4 className="text-xs font-semibold">{t('sharhLite.nextActions')}</h4>
        <ul className="list-inside list-disc text-xs text-muted-foreground">
          {summary.nextActions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </div>

      {summary.claimBreakdownByFinding.length > 0 ? (
        <div className="mt-3 space-y-1">
          <h4 className="text-xs font-semibold">{t('sharhLite.perFinding')}</h4>
          <p className="text-[11px] text-muted-foreground">{t('sharhLite.perFindingHint')}</p>
          <ul className="space-y-1.5">
            {summary.claimBreakdownByFinding.map((row) => (
              <li key={row.bibKey} className="rounded border border-border/80 px-2.5 py-2">
                <span className="text-[11px] font-semibold text-foreground">{row.bibKey}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                  {buildFindingExplanation(t, row)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded border border-border px-2 py-1 text-xs hover:bg-accent"
          onClick={() => void exportSubmissionBundle()}
        >
          {t('sharhLite.exportSubmissionBundle')}
        </button>
        <button
          type="button"
          className="rounded border border-border px-2 py-1 text-xs hover:bg-accent"
          onClick={() => void exportDiagnostic()}
        >
          {t('sharhLite.exportDiagnostic')}
        </button>
      </div>
    </section>
  )
}
