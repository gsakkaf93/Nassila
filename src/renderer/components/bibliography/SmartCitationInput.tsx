import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LuChevronDown, LuChevronUp, LuPlus, LuUpload } from 'react-icons/lu'
import { classifySmartInput, splitSmartIdentifiers } from '../../../engine/parser/smart-input'
import { useAppCommands } from '../../hooks/use-app-commands'
import { useCitationEngine } from '../../hooks/use-citation-engine'
import { useCitationStore } from '../../stores/citation-store'
import { useShellStore } from '../../stores/shell-store'
import { Button } from '../ui/button'
import { Icon } from '../ui/icon'

interface SmartCitationInputProps {
  onImportFiles: (files: File[]) => void
}

function detectedModeKey(kind: ReturnType<typeof classifySmartInput>): string | null {
  switch (kind) {
    case 'identifiers':
      return 'bibliographyStudio.modeIdentifiers'
    case 'structured':
      return 'bibliographyStudio.modeStructured'
    case 'plain-text':
      return 'bibliographyStudio.modePlainText'
    default:
      return null
  }
}

export default function SmartCitationInput({ onImportFiles }: SmartCitationInputProps) {
  const { t } = useTranslation()
  const citationCount = useCitationStore((s) => s.citations.length)
  const networkStatus = useCitationStore((s) => s.networkStatus)
  const rawInput = useShellStore((s) => s.rawInput)
  const setRawInput = useShellStore((s) => s.setRawInput)
  const bibliographyImportStatus = useShellStore((s) => s.bibliographyImportStatus)
  const setBibliographyImportStatus = useShellStore((s) => s.setBibliographyImportStatus)
  const { importReferences } = useAppCommands()
  const { processRawInput, resolveId, batchResolveIds } = useCitationEngine()

  const [bulkOpen, setBulkOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)

  const inputKind = useMemo(() => classifySmartInput(rawInput), [rawInput])
  const modeKey = detectedModeKey(inputKind)

  const handleSubmit = async () => {
    const trimmed = rawInput.trim()
    if (!trimmed || busy) return
    setBusy(true)
    setFeedback(null)
    setBibliographyImportStatus('')
    try {
      if (inputKind === 'identifiers') {
        if (networkStatus !== 'online') {
          setFeedback(t('inputPanel.offline'))
          return
        }
        const ids = splitSmartIdentifiers(trimmed)
        if (ids.length > 1) {
          const items = await batchResolveIds(ids)
          if (items.length > 0) {
            setFeedback(
              t('inputPanel.resolveStatusBatch', { resolved: items.length, total: ids.length })
            )
            setRawInput('')
            setBulkOpen(false)
          } else {
            setFeedback(t('inputPanel.resolveStatusNone'))
          }
          return
        }
        const item = await resolveId(ids[0]!)
        if (item) {
          setFeedback(t('inputPanel.resolveStatusOne', { title: item.title ?? item.id }))
          setRawInput('')
        } else {
          setFeedback(t('inputPanel.resolveStatusOneFail'))
        }
        return
      }

      const result = await processRawInput(trimmed)
      if (result.items.length > 0) {
        setFeedback(t('inputPanel.parseStatusParsed', { count: result.items.length }))
        setRawInput('')
        setBulkOpen(false)
      } else if (result.errors.length > 0) {
        setFeedback(t('inputPanel.parseStatusErrors', { errors: result.errors.join('; ') }))
      } else {
        setFeedback(t('inputPanel.parseStatusNone'))
      }
    } catch (e) {
      setFeedback(t('inputPanel.parseStatusError', { message: (e as Error).message }))
    } finally {
      setBusy(false)
    }
  }

  const statusLine = feedback || bibliographyImportStatus

  // Empty state: centered Editorial Studio smart canvas
  if (citationCount === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center bg-background p-6">
        <div className="w-full max-w-2xl space-y-4">
          <div className="text-center">
            <h2 className="text-base font-semibold text-foreground">
              {t('bibliographyStudio.emptyTitle')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {t('bibliographyStudio.emptySubtitle')}
            </p>
          </div>

          <div className="rounded-xl border border-dashed border-border bg-surface-elevated p-4 shadow-sm">
            <textarea
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault()
                  void handleSubmit()
                }
              }}
              placeholder={t('bibliographyStudio.emptyPlaceholder')}
              className="h-44 w-full resize-none bg-transparent font-mono text-sm leading-relaxed text-foreground placeholder:font-sans placeholder:text-muted-foreground/65 focus:outline-none"
              spellCheck={false}
              dir={rawInput.trim() ? 'auto' : undefined}
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <div className="flex min-w-0 items-center gap-2">
                {modeKey ? (
                  <span className="rounded bg-surface px-2 py-0.5 font-mono text-[11px] font-medium text-primary">
                    {t(modeKey)}
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {t('inputPanel.dropFormats')}
                  </span>
                )}
                {statusLine ? (
                  <span className="truncate text-xs text-primary" title={statusLine}>
                    {statusLine}
                  </span>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void importReferences()}
                >
                  <Icon icon={LuUpload} size={14} className="me-1.5" />
                  {t('toolbar.import')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={!rawInput.trim() || busy}
                  onClick={() => void handleSubmit()}
                >
                  <Icon icon={LuPlus} size={14} className="me-1.5" />
                  {busy ? t('bibliographyStudio.adding') : t('bibliographyStudio.addReferences')}
                </Button>
              </div>
            </div>
          </div>

          <p className="text-center text-[11px] text-muted-foreground">
            {t('bibliographyStudio.dropHint')}
          </p>
        </div>

        <input
          type="file"
          multiple
          hidden
          accept=".bib,.ris,.json,.docx,.pdf,.txt"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? [])
            if (files.length > 0) onImportFiles(files)
            e.target.value = ''
          }}
        />
      </div>
    )
  }

  // Populated state: compact single-row smart bar + optional expandable bulk paste
  return (
    <div className="shrink-0 border-b border-border bg-surface-elevated px-5 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-input bg-surface px-3 py-1 focus-within:ring-2 focus-within:ring-ring">
          <input
            type="text"
            value={bulkOpen ? '' : rawInput}
            disabled={bulkOpen || busy}
            onChange={(e) => setRawInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !bulkOpen) {
                e.preventDefault()
                void handleSubmit()
              }
            }}
            placeholder={t('bibliographyStudio.barPlaceholder')}
            className="min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground placeholder:font-sans placeholder:text-muted-foreground focus:outline-none disabled:opacity-50"
            dir="auto"
          />
          {!bulkOpen && modeKey ? (
            <span className="shrink-0 rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] font-medium text-primary">
              {t(modeKey)}
            </span>
          ) : null}
        </div>
        {!bulkOpen ? (
          <Button
            type="button"
            size="sm"
            disabled={!rawInput.trim() || busy}
            onClick={() => void handleSubmit()}
          >
            {busy ? t('bibliographyStudio.adding') : t('bibliographyStudio.addShort')}
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setBulkOpen((v) => !v)}
        >
          <Icon icon={bulkOpen ? LuChevronUp : LuChevronDown} size={14} className="me-1" />
          {t('bibliographyStudio.bulkPaste')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void importReferences()}
        >
          <Icon icon={LuUpload} size={14} className="me-1" />
          {t('toolbar.import')}
        </Button>
      </div>

      {bulkOpen ? (
        <div className="mt-2 space-y-2 rounded-lg border border-border bg-surface p-2.5">
          <textarea
            value={rawInput}
            onChange={(e) => setRawInput(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault()
                void handleSubmit()
              }
            }}
            placeholder={t('bibliographyStudio.emptyPlaceholder')}
            className="h-28 w-full resize-y bg-transparent font-mono text-xs leading-relaxed text-foreground placeholder:font-sans placeholder:text-muted-foreground/65 focus:outline-none"
            spellCheck={false}
            dir="auto"
          />
          <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
            <span className="text-[11px] text-muted-foreground">
              {modeKey ? t(modeKey) : t('bibliographyStudio.bulkHint')}
            </span>
            <Button
              type="button"
              size="sm"
              disabled={!rawInput.trim() || busy}
              onClick={() => void handleSubmit()}
            >
              {busy ? t('bibliographyStudio.adding') : t('bibliographyStudio.addReferences')}
            </Button>
          </div>
        </div>
      ) : null}

      {statusLine ? (
        <p className="mt-1.5 truncate text-[11px] text-primary" title={statusLine}>
          {statusLine}
        </p>
      ) : null}
    </div>
  )
}
