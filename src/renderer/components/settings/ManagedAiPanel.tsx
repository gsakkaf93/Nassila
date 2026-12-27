import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AiDownloadProgress, AiFolderScanResult, AiRuntimeStatus } from '../../../shared/desktop-api'
import { NASSILA_MODEL_ARTIFACTS } from '../../../shared/nassila-agent-tasks'
import { useManuscriptAuditStore } from '../../stores/manuscript-audit-store'
import { pushToast } from '../../lib/notify'
import { Button } from '../ui/button'

function formatSize(bytes: number): string {
  if (bytes <= 0) return '0 MB'
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`
}

function basenameOf(filePath: string): string {
  const parts = filePath.split(/[/\\]/)
  return parts[parts.length - 1] || filePath
}

export default function ManagedAiPanel() {
  const { t } = useTranslation()
  const [status, setStatus] = useState<AiRuntimeStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [progress, setProgress] = useState<AiDownloadProgress | null>(null)
  const [scanResult, setScanResult] = useState<AiFolderScanResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  const setLlmEnabled = useManuscriptAuditStore((s) => s.setLlmEnabled)
  const setLlmPresetId = useManuscriptAuditStore((s) => s.setLlmPresetId)
  const setLlmBaseUrl = useManuscriptAuditStore((s) => s.setLlmBaseUrl)
  const setLlmModel = useManuscriptAuditStore((s) => s.setLlmModel)
  const setEmbedEnabled = useManuscriptAuditStore((s) => s.setEmbedEnabled)
  const setEmbedBaseUrl = useManuscriptAuditStore((s) => s.setEmbedBaseUrl)

  const syncUrlsFromStatus = useCallback(
    (next: AiRuntimeStatus) => {
      if (next.sanadUrl) {
        setLlmEnabled(true)
        setLlmPresetId('llamacpp')
        setLlmBaseUrl(next.sanadUrl)
        setLlmModel(NASSILA_MODEL_ARTIFACTS.sanad7b)
      }
      if (next.embedUrl) {
        setEmbedEnabled(true)
        setEmbedBaseUrl(next.embedUrl)
      }
    },
    [setEmbedBaseUrl, setEmbedEnabled, setLlmBaseUrl, setLlmEnabled, setLlmModel, setLlmPresetId]
  )

  const syncReadyFlagsFromStatus = useCallback(
    (next: AiRuntimeStatus) => {
      if (next.sanadModelReady) {
        setLlmEnabled(true)
        setLlmPresetId('llamacpp')
        setLlmModel(NASSILA_MODEL_ARTIFACTS.sanad7b)
      }
      if (next.embedModelReady) {
        setEmbedEnabled(true)
      }
    },
    [setEmbedEnabled, setLlmEnabled, setLlmModel, setLlmPresetId]
  )

  const refresh = useCallback(async () => {
    if (!window.api?.aiRuntimeStatus) return
    setLoading(true)
    try {
      const s = await window.api.aiRuntimeStatus()
      setStatus(s)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const unsub = window.api?.onAiDownloadProgress?.((p) => {
      setProgress(p)
    })
    return () => {
      unsub?.()
    }
  }, [refresh])

  if (!window.api?.aiRuntimeStatus) return null

  const runDownload = async (component: 'engine_vulkan' | 'engine_cpu' | 'sanad_7b' | 'embed_gemma' | 'all') => {
    if (!window.api?.aiRuntimeDownload) return
    setBusyAction(`download:${component}`)
    setError(null)
    setProgress({ component, stage: 'downloading', bytesDownloaded: 0, totalBytes: null })
    try {
      const next = await window.api.aiRuntimeDownload(component)
      setStatus(next)
      syncReadyFlagsFromStatus(next)
      pushToast('success', t('settings.managedAi.downloadDone'))
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (!msg.toLowerCase().includes('cancel')) {
        setError(msg)
      }
    } finally {
      setBusyAction(null)
      setProgress(null)
    }
  }

  const runCancel = async () => {
    await window.api?.aiRuntimeCancelDownload?.()
  }

  const runLocate = async (component: 'engine' | 'sanad_7b' | 'embed_gemma') => {
    if (!window.api?.aiRuntimePickAndLink) return
    setBusyAction(`link:${component}`)
    setError(null)
    try {
      const next = await window.api.aiRuntimePickAndLink(component)
      setStatus(next)
      syncReadyFlagsFromStatus(next)
      if (
        (component === 'engine' && next.engineSource === 'linked') ||
        (component === 'sanad_7b' && next.sanadSource === 'linked') ||
        (component === 'embed_gemma' && next.embedSource === 'linked')
      ) {
        pushToast('success', t('settings.managedAi.linkedDone'))
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyAction(null)
    }
  }

  const runScanFolder = async () => {
    if (!window.api?.aiRuntimeScanFolder) return
    setBusyAction('scan')
    setError(null)
    try {
      const res = await window.api.aiRuntimeScanFolder()
      if (!res.root) return
      setScanResult(res)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyAction(null)
    }
  }

  const runApplyScan = async () => {
    if (!scanResult || !window.api?.aiRuntimeApplyLinks) return
    setBusyAction('apply-scan')
    setError(null)
    try {
      const next = await window.api.aiRuntimeApplyLinks({
        engineBin: scanResult.engineBin,
        sanadModel: scanResult.sanadModel,
        embedModel: scanResult.embedModel
      })
      setStatus(next)
      syncReadyFlagsFromStatus(next)
      setScanResult(null)
      pushToast('success', t('settings.managedAi.linkedDone'))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyAction(null)
    }
  }

  const runUnlink = async (component: 'engine' | 'sanad_7b' | 'embed_gemma') => {
    if (!window.api?.aiRuntimeUnlink) return
    setBusyAction(`unlink:${component}`)
    setError(null)
    try {
      const next = await window.api.aiRuntimeUnlink(component)
      setStatus(next)
      pushToast('info', t('settings.managedAi.unlinkedDone'))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyAction(null)
    }
  }

  const runStart = async (service: 'sanad' | 'embed' | 'all') => {
    if (!window.api?.aiRuntimeStart) return
    setBusyAction(`start:${service}`)
    setError(null)
    try {
      const next = await window.api.aiRuntimeStart(service)
      setStatus(next)
      syncUrlsFromStatus(next)
      pushToast('success', t('settings.managedAi.started'))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyAction(null)
    }
  }

  const runStop = async () => {
    if (!window.api?.aiRuntimeStop) return
    setBusyAction('stop')
    setError(null)
    try {
      const next = await window.api.aiRuntimeStop('all')
      setStatus(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyAction(null)
    }
  }

  const runRemove = async (component: 'engine' | 'sanad_7b' | 'embed_gemma') => {
    if (!window.api?.aiRuntimeRemove) return
    setBusyAction(`remove:${component}`)
    setError(null)
    try {
      const next = await window.api.aiRuntimeRemove(component)
      setStatus(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyAction(null)
    }
  }

  const allInstalled = Boolean(status?.engineReady && status?.sanadModelReady && status?.embedModelReady)
  const anyInstalled = Boolean(status?.engineReady && (status?.sanadModelReady || status?.embedModelReady))
  const anyRunning = Boolean(status?.sanadRunning || status?.embedRunning)
  const recommendedEngine =
    status?.hardware.recommendedBackend === 'vulkan' ? 'engine_vulkan' : 'engine_cpu'
  const scanHasMatches = Boolean(
    scanResult && (scanResult.engineBin || scanResult.sanadModel || scanResult.embedModel)
  )

  const pct =
    progress?.totalBytes && progress.totalBytes > 0
      ? Math.min(100, Math.round((progress.bytesDownloaded / progress.totalBytes) * 100))
      : null

  return (
    <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold text-foreground">{t('settings.managedAi.title')}</h4>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
            {t('settings.managedAi.subtitle')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {status?.hardware ? (
            <span className="rounded border border-border bg-card px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
              {status.hardware.gpuName
                ? `${status.hardware.gpuName}${status.hardware.vramGb ? ` (${status.hardware.vramGb} GB)` : ''}`
                : t('settings.managedAi.cpuOnly')}
            </span>
          ) : null}
          {window.api?.aiRuntimeScanFolder ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busyAction !== null}
              onClick={() => void runScanFolder()}
            >
              {busyAction === 'scan'
                ? t('settings.managedAi.scanning')
                : t('settings.managedAi.scanFolder')}
            </Button>
          ) : null}
        </div>
      </div>

      {scanResult ? (
        <div className="space-y-2 rounded-md border border-primary/40 bg-card p-3 text-xs">
          <div className="flex items-start justify-between gap-2">
            <p className="font-medium text-foreground">{t('settings.managedAi.scanTitle')}</p>
            <span className="truncate font-mono text-[10px] text-muted-foreground" title={scanResult.root ?? undefined}>
              {scanResult.root}
            </span>
          </div>
          {scanHasMatches ? (
            <ul className="space-y-1 text-[11px] text-muted-foreground">
              {scanResult.engineBin ? (
                <li className="truncate" title={scanResult.engineBin}>
                  <span className="font-medium text-foreground">{t('settings.managedAi.engineLabel')}:</span>{' '}
                  <span className="font-mono">{basenameOf(scanResult.engineBin)}</span>{' '}
                  <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10px]">
                    {scanResult.engineBackend ?? 'cpu'}
                  </span>
                </li>
              ) : null}
              {scanResult.sanadModel ? (
                <li className="truncate" title={scanResult.sanadModel}>
                  <span className="font-medium text-foreground">{t('settings.managedAi.sanadLabel')}:</span>{' '}
                  <span className="font-mono">{basenameOf(scanResult.sanadModel)}</span> ({formatSize(scanResult.sanadBytes)})
                </li>
              ) : null}
              {scanResult.embedModel ? (
                <li className="truncate" title={scanResult.embedModel}>
                  <span className="font-medium text-foreground">{t('settings.managedAi.embedLabel')}:</span>{' '}
                  <span className="font-mono">{basenameOf(scanResult.embedModel)}</span> ({formatSize(scanResult.embedBytes)})
                </li>
              ) : null}
            </ul>
          ) : (
            <p className="text-[11px] text-muted-foreground">{t('settings.managedAi.scanEmpty')}</p>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {scanHasMatches ? (
              <Button size="sm" disabled={busyAction !== null} onClick={() => void runApplyScan()}>
                {t('settings.managedAi.linkDetected')}
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" onClick={() => setScanResult(null)}>
              {t('settings.managedAi.cancel')}
            </Button>
          </div>
          <p className="text-[10px] text-muted-foreground">{t('settings.managedAi.linkSafetyNote')}</p>
        </div>
      ) : null}

      {loading && !status ? (
        <p className="text-xs text-muted-foreground">{t('settings.managedAi.checking')}</p>
      ) : null}

      {status ? (
        <>
          <div className="divide-y divide-border rounded-md border border-border bg-card text-xs">
            {/* Engine Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
                  <span>{t('settings.managedAi.engineLabel')}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    (
                    {status.llamaVersion && status.llamaVersion !== 'latest'
                      ? t('settings.managedAi.latestTagWithVersion', { version: status.llamaVersion })
                      : t('settings.managedAi.latestTag')}
                    )
                  </span>
                  {status.engineSource === 'linked' ? (
                    <span className="rounded bg-verdict-info-soft px-1.5 py-0.5 text-[10px] font-medium text-verdict-info">
                      {t('settings.managedAi.linkedBadge')}
                    </span>
                  ) : null}
                </div>
                <div className="truncate text-[11px] text-muted-foreground" title={status.enginePath ?? undefined}>
                  {status.engineReady
                    ? t('settings.managedAi.engineReady', { backend: status.engineBackend ?? 'cpu' })
                    : t('settings.managedAi.engineMissing')}
                  {status.engineSource === 'linked' && status.enginePath ? (
                    <span className="ms-1.5 font-mono text-[10px]">{basenameOf(status.enginePath)}</span>
                  ) : null}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {!status.engineReady ? (
                  <>
                    {window.api?.aiRuntimePickAndLink ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyAction !== null}
                        onClick={() => void runLocate('engine')}
                      >
                        {t('settings.managedAi.locateFile')}
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busyAction !== null}
                      onClick={() => void runDownload(recommendedEngine)}
                    >
                      {t('settings.managedAi.install')}
                    </Button>
                  </>
                ) : (
                  <>
                    {window.api?.aiRuntimePickAndLink ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyAction !== null}
                        onClick={() => void runLocate('engine')}
                      >
                        {t('settings.managedAi.changeFile')}
                      </Button>
                    ) : null}
                    {status.engineSource === 'linked' ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyAction !== null}
                        onClick={() => void runUnlink('engine')}
                      >
                        {t('settings.managedAi.unlink')}
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyAction !== null}
                        onClick={() => void runRemove('engine')}
                      >
                        {t('settings.managedAi.remove')}
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Sanad 7B Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
                  <span>{t('settings.managedAi.sanadLabel')}</span>
                  {status.sanadSource === 'linked' ? (
                    <span className="rounded bg-verdict-info-soft px-1.5 py-0.5 text-[10px] font-medium text-verdict-info">
                      {t('settings.managedAi.linkedBadge')}
                    </span>
                  ) : null}
                  {status.sanadRunning ? (
                    <span className="rounded bg-[var(--verdict-pass-soft)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--verdict-pass)]">
                      {t('settings.managedAi.running')}
                    </span>
                  ) : null}
                </div>
                <div className="truncate text-[11px] text-muted-foreground" title={status.sanadModelPath ?? undefined}>
                  {status.sanadModelReady
                    ? t('settings.managedAi.modelReady', { size: formatSize(status.sanadModelBytes) })
                    : t('settings.managedAi.sanadMissing')}
                  {status.sanadSource === 'linked' && status.sanadModelPath ? (
                    <span className="ms-1.5 font-mono text-[10px]">{basenameOf(status.sanadModelPath)}</span>
                  ) : null}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {!status.sanadModelReady ? (
                  <>
                    {window.api?.aiRuntimePickAndLink ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyAction !== null}
                        onClick={() => void runLocate('sanad_7b')}
                      >
                        {t('settings.managedAi.locateFile')}
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busyAction !== null}
                      onClick={() => void runDownload('sanad_7b')}
                    >
                      {t('settings.managedAi.install')}
                    </Button>
                  </>
                ) : (
                  <>
                    {window.api?.aiRuntimePickAndLink ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyAction !== null}
                        onClick={() => void runLocate('sanad_7b')}
                      >
                        {t('settings.managedAi.changeFile')}
                      </Button>
                    ) : null}
                    {status.sanadSource === 'linked' ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyAction !== null}
                        onClick={() => void runUnlink('sanad_7b')}
                      >
                        {t('settings.managedAi.unlink')}
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyAction !== null}
                        onClick={() => void runRemove('sanad_7b')}
                      >
                        {t('settings.managedAi.remove')}
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* EmbeddingGemma Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
                  <span>{t('settings.managedAi.embedLabel')}</span>
                  {status.embedSource === 'linked' ? (
                    <span className="rounded bg-verdict-info-soft px-1.5 py-0.5 text-[10px] font-medium text-verdict-info">
                      {t('settings.managedAi.linkedBadge')}
                    </span>
                  ) : null}
                  {status.embedRunning ? (
                    <span className="rounded bg-[var(--verdict-pass-soft)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--verdict-pass)]">
                      {t('settings.managedAi.running')}
                    </span>
                  ) : null}
                </div>
                <div className="truncate text-[11px] text-muted-foreground" title={status.embedModelPath ?? undefined}>
                  {status.embedModelReady
                    ? t('settings.managedAi.embedReady', { size: formatSize(status.embedModelBytes) })
                    : t('settings.managedAi.embedMissing')}
                  {status.embedSource === 'linked' && status.embedModelPath ? (
                    <span className="ms-1.5 font-mono text-[10px]">{basenameOf(status.embedModelPath)}</span>
                  ) : null}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {!status.embedModelReady ? (
                  <>
                    {window.api?.aiRuntimePickAndLink ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyAction !== null}
                        onClick={() => void runLocate('embed_gemma')}
                      >
                        {t('settings.managedAi.locateFile')}
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busyAction !== null}
                      onClick={() => void runDownload('embed_gemma')}
                    >
                      {t('settings.managedAi.install')}
                    </Button>
                  </>
                ) : (
                  <>
                    {window.api?.aiRuntimePickAndLink ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyAction !== null}
                        onClick={() => void runLocate('embed_gemma')}
                      >
                        {t('settings.managedAi.changeFile')}
                      </Button>
                    ) : null}
                    {status.embedSource === 'linked' ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyAction !== null}
                        onClick={() => void runUnlink('embed_gemma')}
                      >
                        {t('settings.managedAi.unlink')}
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyAction !== null}
                        onClick={() => void runRemove('embed_gemma')}
                      >
                        {t('settings.managedAi.remove')}
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          {progress ? (
            <div className="space-y-1.5 rounded-md border border-border bg-card p-2.5 text-xs">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-foreground">
                  {progress.stage === 'extracting'
                    ? t('settings.managedAi.extracting')
                    : t('settings.managedAi.downloading', {
                        component: progress.component,
                        downloaded: formatSize(progress.bytesDownloaded),
                        total: progress.totalBytes ? formatSize(progress.totalBytes) : '—'
                      })}
                </span>
                <Button size="sm" variant="ghost" onClick={() => void runCancel()}>
                  {t('settings.managedAi.cancel')}
                </Button>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-[width] duration-150"
                  style={{ width: `${pct ?? 20}%` }}
                />
              </div>
            </div>
          ) : null}

          {error ? <p className="text-xs text-[var(--verdict-warn)]">{error}</p> : null}

          <div className="flex flex-wrap items-center gap-2">
            {!allInstalled ? (
              <Button
                size="sm"
                disabled={busyAction !== null}
                onClick={() => void runDownload('all')}
              >
                {busyAction === 'download:all'
                  ? t('settings.managedAi.installing')
                  : t('settings.managedAi.installAll')}
              </Button>
            ) : null}
            {anyInstalled && !anyRunning ? (
              <Button
                size="sm"
                variant={allInstalled ? 'default' : 'secondary'}
                disabled={busyAction !== null}
                onClick={() => void runStart('all')}
              >
                {busyAction === 'start:all'
                  ? t('settings.managedAi.starting')
                  : t('settings.managedAi.startNow')}
              </Button>
            ) : null}
            {anyRunning ? (
              <Button size="sm" variant="outline" disabled={busyAction !== null} onClick={() => void runStop()}>
                {t('settings.managedAi.stopAll')}
              </Button>
            ) : null}
          </div>

          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {t('settings.managedAi.splitNote')}
          </p>
        </>
      ) : null}
    </div>
  )
}
