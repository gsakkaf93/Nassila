import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  computePredatoryListCadence,
  type PredatoryRefreshStatus
} from '../../../engine/predatory/cadence'
import { useCitationStore } from '../../stores/citation-store'
import { pushToast } from '../../lib/notify'
import { Button } from '../ui/button'

function cadenceChipClass(status: PredatoryRefreshStatus): string {
  switch (status) {
    case 'fresh':
      return 'bg-verdict-pass-soft text-verdict-pass'
    case 'due':
      return 'bg-verdict-warn-soft text-verdict-warn'
    case 'stale':
      return 'bg-verdict-fail-soft text-verdict-fail'
    case 'bundled_only':
      return 'bg-surface text-muted-foreground'
  }
}

export default function PredatoryListSettings() {
  const { t } = useTranslation()
  const predatoryListMeta = useCitationStore((s) => s.predatoryListMeta)
  const setPredatoryListMeta = useCitationStore((s) => s.setPredatoryListMeta)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    if (!window.api?.predatory || predatoryListMeta) return
    void window.api.predatory.getStatus().then(setPredatoryListMeta).catch(() => {})
  }, [predatoryListMeta, setPredatoryListMeta])

  const cadence = useMemo(
    () => computePredatoryListCadence(predatoryListMeta ?? {}),
    [predatoryListMeta]
  )

  const handleRefreshStatus = async () => {
    if (!window.api?.predatory?.getStatus) return
    setRefreshing(true)
    try {
      const next = await window.api.predatory.getStatus()
      setPredatoryListMeta(next)
      pushToast('success', t('predatoryUpdates.statusRefreshed'))
    } catch {
      pushToast('error', t('predatoryUpdates.statusRefreshFailed'))
    } finally {
      setRefreshing(false)
    }
  }

  const formattedFetchedAt = cadence.fetchedAt
    ? cadence.fetchedAt.slice(0, 10)
    : null
  const formattedCheckedAt = cadence.lastCheckedAt
    ? cadence.lastCheckedAt.slice(0, 10)
    : null

  return (
    <div className="mt-4 rounded-md border border-border bg-muted/20 p-3 text-start">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-xs font-semibold text-foreground">
            {t('predatoryUpdates.sectionTitle')}
          </h3>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${cadenceChipClass(cadence.status)}`}
          >
            {t(`predatoryUpdates.cadence.${cadence.status}`)}
          </span>
        </div>
        {window.api?.predatory ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 px-2 text-[11px]"
            disabled={refreshing}
            onClick={() => void handleRefreshStatus()}
          >
            {refreshing ? t('predatoryUpdates.checking') : t('predatoryUpdates.checkStatus')}
          </Button>
        ) : null}
      </div>
      <dl className="mt-2 space-y-0.5 text-[11px] text-muted-foreground">
        <div>
          <span className="font-medium text-foreground/90">{t('predatoryUpdates.versionLabel')}: </span>
          <span className="font-mono">{cadence.version ?? '—'}</span>
        </div>
        <div>
          <span className="font-medium text-foreground/90">{t('predatoryUpdates.originLabel')}: </span>
          {cadence.origin === 'downloaded'
            ? t('predatoryUpdates.originDownloaded')
            : t('predatoryUpdates.originBundled')}
        </div>
        {cadence.entryCount !== null ? (
          <div>
            <span className="font-medium text-foreground/90">{t('predatoryUpdates.entriesLabel')}: </span>
            <span className="tabular-nums">{cadence.entryCount}</span>
          </div>
        ) : null}
        {cadence.ageDays !== null ? (
          <div>
            <span className="font-medium text-foreground/90">{t('predatoryUpdates.ageLabel')}: </span>
            <span className="tabular-nums">
              {t('predatoryUpdates.ageDays', { count: cadence.ageDays })}
            </span>
            {formattedFetchedAt ? (
              <span className="ms-1 font-mono" dir="ltr">
                ({formattedFetchedAt})
              </span>
            ) : null}
          </div>
        ) : null}
        {formattedCheckedAt ? (
          <div>
            <span className="font-medium text-foreground/90">{t('predatoryUpdates.lastCheckedLabel')}: </span>
            <span className="font-mono" dir="ltr">
              {formattedCheckedAt}
            </span>
          </div>
        ) : null}
        <div className="pt-1 text-muted-foreground/90">
          {cadence.status === 'bundled_only'
            ? t('predatoryUpdates.bundledNote')
            : cadence.status === 'stale'
              ? t('predatoryUpdates.staleNote')
              : cadence.status === 'due'
                ? t('predatoryUpdates.dueNote')
                : t('predatoryUpdates.freshNote')}
        </div>
      </dl>
    </div>
  )
}
