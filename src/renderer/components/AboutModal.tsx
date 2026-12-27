import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { AppUpdateCheckResult, AppUpdateProgress } from '../../shared/desktop-api'
import i18n from '../i18n/config'
import nassilaMarkUrl from '../assets/nassila-mark.png'
import { Button } from './ui/button'
import { SimpleMarkdown } from './ui/SimpleMarkdown'
import { useShellStore } from '../stores/shell-store'

function formatMegabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1)
}

export default function AboutModal() {
  const open = useShellStore((s) => s.aboutModalOpen)
  const checkUpdatesOnOpen = useShellStore((s) => s.checkUpdatesOnAboutOpen)
  const clearCheckUpdatesOnOpen = useShellStore((s) => s.clearCheckUpdatesOnAboutOpen)
  const setAboutModalOpen = useShellStore((s) => s.setAboutModalOpen)
  const { t } = useTranslation()
  const [meta, setMeta] = useState<{ name?: string; version?: string } | null>(null)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [installingUpdate, setInstallingUpdate] = useState(false)
  const [installProgress, setInstallProgress] = useState<AppUpdateProgress | null>(null)
  const [installError, setInstallError] = useState<string | null>(null)
  const [updateResult, setUpdateResult] = useState<AppUpdateCheckResult | null>(null)
  const product = t('app.productName')

  const handleCheckUpdates = useCallback(async () => {
    if (!window.api?.checkForUpdates) return
    setCheckingUpdate(true)
    setInstallError(null)
    try {
      const result = await window.api.checkForUpdates()
      setUpdateResult(result)
    } catch (err) {
      setUpdateResult({
        currentVersion: meta?.version ?? '3.1.0',
        latestVersion: null,
        updateAvailable: false,
        canAutoUpdate: false,
        releaseUrl: null,
        releaseNotes: null,
        publishedAt: null,
        status: 'error',
        error: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setCheckingUpdate(false)
    }
  }, [meta?.version])

  const handleInstallUpdate = useCallback(async () => {
    if (!window.api?.installUpdate) return
    setInstallingUpdate(true)
    setInstallError(null)
    setInstallProgress({ stage: 'downloading', bytesDownloaded: 0, totalBytes: null })
    try {
      await window.api.installUpdate()
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : String(err))
      setInstallingUpdate(false)
      setInstallProgress(null)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setUpdateResult(null)
    setInstallError(null)
    setInstallProgress(null)
    setInstallingUpdate(false)
    void window.api
      ?.getAppAbout()
      .then((m) => {
        if (!cancelled) setMeta(m ?? null)
      })
      .catch(() => {
        if (!cancelled) setMeta(null)
      })
    const unsub = window.api?.onUpdateDownloadProgress?.((p) => {
      if (!cancelled) setInstallProgress(p)
    })
    return () => {
      cancelled = true
      unsub?.()
    }
  }, [open])

  useEffect(() => {
    if (open && checkUpdatesOnOpen) {
      clearCheckUpdatesOnOpen()
      void handleCheckUpdates()
    }
  }, [checkUpdatesOnOpen, clearCheckUpdatesOnOpen, handleCheckUpdates, open])

  if (!open || typeof document === 'undefined') return null

  const pct =
    installProgress?.totalBytes && installProgress.totalBytes > 0
      ? Math.min(100, Math.round((installProgress.bytesDownloaded / installProgress.totalBytes) * 100))
      : null

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="about-title"
      onClick={() => setAboutModalOpen(false)}
      onKeyDown={(e) => e.key === 'Escape' && setAboutModalOpen(false)}
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-xl border border-border bg-card p-6 shadow-xl"
        dir={i18n.language === 'ar' ? 'rtl' : 'ltr'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3">
          <img
            src={nassilaMarkUrl}
            alt=""
            aria-hidden="true"
            className="h-8 w-8 shrink-0 select-none rounded-lg"
          />
          <div className="min-w-0">
            <h2 id="about-title" className="text-lg font-semibold leading-tight text-foreground">
              {t('about.title', { name: meta?.name ?? product })}
            </h2>
            <p className="mt-0.5 text-sm font-medium text-foreground">{t('about.subtitle')}</p>
          </div>
        </div>
        <dl className="mt-4 space-y-1 text-xs text-muted-foreground">
          <div className="flex gap-2">
            <dt className="font-medium text-foreground">{t('about.versionLabel')}</dt>
            <dd className="font-mono tabular-nums">{meta?.version ?? '—'}</dd>
          </div>
        </dl>

        {window.api?.checkForUpdates ? (
          <div className="mt-4 rounded-lg border border-border bg-background/60 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">{t('about.updates.title')}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={checkingUpdate || installingUpdate}
                onClick={() => void handleCheckUpdates()}
              >
                {checkingUpdate ? t('about.updates.checking') : t('about.updates.check')}
              </Button>
            </div>
            {updateResult ? (
              <div className="mt-3 space-y-2.5 text-xs">
                {updateResult.status === 'up_to_date' ? (
                  <p className="text-[var(--verdict-pass)]">
                    {t('about.updates.upToDate', { version: updateResult.currentVersion })}
                  </p>
                ) : null}
                {updateResult.status === 'update_available' ? (
                  <>
                    <p className="font-medium leading-normal text-foreground">
                      {t('about.updates.available', {
                        version: updateResult.latestVersion ?? ''
                      })}
                    </p>
                    {updateResult.releaseNotes ? (
                      <div className="max-h-48 overflow-y-auto rounded-md border border-border/70 bg-card p-3">
                        <SimpleMarkdown
                          markdown={updateResult.releaseNotes}
                          onOpenLink={(url) => void window.api?.openExternalUrl?.(url)}
                        />
                      </div>
                    ) : null}

                    {installingUpdate && installProgress ? (
                      <div className="space-y-1.5 rounded-md border border-border bg-card p-2.5">
                        <div className="flex items-center justify-between text-[11px] text-foreground">
                          <span>
                            {installProgress.stage === 'installing'
                              ? t('about.updates.installing')
                              : t('about.updates.downloading', {
                                  downloaded: formatMegabytes(installProgress.bytesDownloaded),
                                  total: installProgress.totalBytes
                                    ? formatMegabytes(installProgress.totalBytes)
                                    : '—'
                                })}
                          </span>
                          {pct !== null ? (
                            <span className="font-mono tabular-nums text-muted-foreground">{pct}%</span>
                          ) : null}
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full bg-primary transition-[width] duration-150"
                            style={{ width: `${installProgress.stage === 'installing' ? 100 : (pct ?? 25)}%` }}
                          />
                        </div>
                      </div>
                    ) : null}

                    {installError ? (
                      <p className="text-[var(--verdict-warn)]">
                        {t('about.updates.installFailed', { message: installError })}
                      </p>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {updateResult.canAutoUpdate && window.api?.installUpdate ? (
                        <Button
                          type="button"
                          size="sm"
                          disabled={installingUpdate}
                          onClick={() => void handleInstallUpdate()}
                        >
                          {installingUpdate
                            ? t('about.updates.installingShort')
                            : t('about.updates.installNow', {
                                version: updateResult.latestVersion ?? ''
                              })}
                        </Button>
                      ) : null}
                      {updateResult.releaseUrl ? (
                        <Button
                          type="button"
                          size="sm"
                          variant={updateResult.canAutoUpdate ? 'outline' : 'default'}
                          disabled={installingUpdate}
                          onClick={() => void window.api?.openExternalUrl?.(updateResult.releaseUrl!)}
                        >
                          {t('about.updates.openRelease')}
                        </Button>
                      ) : null}
                    </div>

                    {updateResult.installFlavor === 'portable' ? (
                      <p className="text-[11px] text-muted-foreground">
                        {t('about.updates.portableHint')}
                      </p>
                    ) : null}
                  </>
                ) : null}
                {updateResult.status === 'error' ? (
                  <p className="text-[var(--verdict-warn)]">
                    {t('about.updates.error', { message: updateResult.error ?? 'Unknown error' })}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        <ul className="mt-4 space-y-2 text-sm leading-relaxed text-foreground">
          <li>{t('about.shortBody', { name: meta?.name ?? product })}</li>
          <li>{t('about.shortWorkflow')}</li>
          <li>{t('about.privacyShort')}</li>
        </ul>
        <p className="mt-4 text-xs text-muted-foreground">{t('about.oss')}</p>
        <p className="mt-2 text-xs text-muted-foreground">{t('about.credit')}</p>
        <div className="mt-6 flex justify-end">
          <Button type="button" size="sm" onClick={() => setAboutModalOpen(false)}>
            {t('about.close')}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  )
}
