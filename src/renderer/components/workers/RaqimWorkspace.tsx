import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCitationEngine } from '../../hooks/use-citation-engine'
import { useCitationStore } from '../../stores/citation-store'
import { useShellStore } from '../../stores/shell-store'
import type { InputFormat } from '../../../engine/types'
import SmartCitationInput from '../bibliography/SmartCitationInput'
import StyleExportBar from '../bibliography/StyleExportBar'
import OutputPanel from '../OutputPanel'
import BibliographyDrawer from '../shell/BibliographyDrawer'

function inputFormatFromFileExtension(ext: string | undefined): InputFormat | undefined {
  if (!ext) return undefined
  if (ext === 'bib') return 'bibtex'
  if (ext === 'ris') return 'ris'
  if (ext === 'json') return 'csl-json'
  return undefined
}

/** Raqim Bibliography Studio — single smart input, full-width review/preview, sticky style & export bar. */
export default function RaqimWorkspace() {
  const { t } = useTranslation()
  const [dragOver, setDragOver] = useState(false)
  const citationCount = useCitationStore((s) => s.citations.length)
  const setBibliographyImportStatus = useShellStore((s) => s.setBibliographyImportStatus)
  const { processRawInput, ingestItems } = useCitationEngine()

  const handleFileImport = useCallback(
    async (files: File[]) => {
      for (const file of files) {
        try {
          const ext = file.name.split('.').pop()?.toLowerCase()
          if (ext === 'docx' || ext === 'pdf') {
            const buffer = await file.arrayBuffer()
            const { parseDocx, parsePdf } = await import('../../../engine/parser/document')
            const result = ext === 'docx' ? await parseDocx(buffer) : await parsePdf(buffer)
            if (result.items.length > 0) ingestItems(result.items)
            setBibliographyImportStatus(
              result.items.length > 0
                ? t('inputPanel.importStatus', { count: result.items.length, file: file.name })
                : result.errors[0] || t('inputPanel.importDocxFail', { file: file.name })
            )
            continue
          }
          const text = await file.text()
          const result = await processRawInput(text, inputFormatFromFileExtension(ext))
          setBibliographyImportStatus(
            t('inputPanel.importStatus', { count: result.items.length, file: file.name })
          )
        } catch (e) {
          setBibliographyImportStatus(
            t('inputPanel.importReadError', { file: file.name, message: (e as Error).message })
          )
        }
      }
    },
    [ingestItems, processRawInput, setBibliographyImportStatus, t]
  )

  return (
    <div
      className="relative flex flex-1 flex-col overflow-hidden bg-background"
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        const files = Array.from(e.dataTransfer.files)
        if (files.length > 0) void handleFileImport(files)
      }}
    >
      <SmartCitationInput onImportFiles={(files) => void handleFileImport(files)} />

      {citationCount > 0 ? (
        <>
          <div className="min-h-0 flex-1 overflow-hidden">
            <OutputPanel />
          </div>
          <StyleExportBar />
        </>
      ) : null}

      {dragOver ? (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-primary/10">
          <div className="rounded-xl border-2 border-dashed border-primary bg-background/95 px-8 py-6 text-center shadow-sm">
            <p className="text-base font-semibold text-primary">{t('inputPanel.dropTitle')}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t('inputPanel.dropFormats')}</p>
          </div>
        </div>
      ) : null}

      <BibliographyDrawer />
    </div>
  )
}
