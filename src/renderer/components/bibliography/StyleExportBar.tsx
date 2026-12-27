import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LuCopy, LuDownload, LuSlidersHorizontal } from 'react-icons/lu'
import { useAppCommands } from '../../hooks/use-app-commands'
import { useCitationEngine } from '../../hooks/use-citation-engine'
import { useCitationStore } from '../../stores/citation-store'
import { useShellStore } from '../../stores/shell-store'
import type { OutputListFilter } from '../../utils/output-filters'
import TargetSelector from '../TargetSelector'
import { Button } from '../ui/button'
import { DropdownMenu, DropdownMenuItem } from '../ui/dropdown-menu'
import { Icon } from '../ui/icon'

const QUICK_STYLES = [
  { id: 'apa-7th', label: 'APA 7th' },
  { id: 'vancouver', label: 'Vancouver' },
  { id: 'ieee', label: 'IEEE' },
  { id: 'chicago-author-date', label: 'Chicago' },
  { id: 'harvard-cite-them-right', label: 'Harvard' }
] as const

const HEALTH_FILTERS: OutputListFilter[] = ['all', 'issues', 'duplicates', 'predatory', 'no-doi']

export default function StyleExportBar() {
  const { t } = useTranslation()
  const [stylePickerOpen, setStylePickerOpen] = useState(false)
  const citations = useCitationStore((s) => s.citations)
  const selectedStyleId = useCitationStore((s) => s.selectedStyleId)
  const selectedJournal = useCitationStore((s) => s.selectedJournal)
  const issues = useCitationStore((s) => s.issues)
  const duplicates = useCitationStore((s) => s.duplicates)
  const predatoryFlags = useCitationStore((s) => s.predatoryFlags)

  const raqimListFilter = useShellStore((s) => s.raqimListFilter) ?? 'all'
  const clearRaqimListFilter = useShellStore((s) => s.clearRaqimListFilter)
  const viewMode = useShellStore((s) => s.bibliographyViewMode)
  const setViewMode = useShellStore((s) => s.setBibliographyViewMode)

  const { changeStyle } = useCitationEngine()
  const {
    copyFormattedBibliography,
    exportBibliography,
    exportBibtex,
    exportCslJson,
    exportRis
  } = useAppCommands()

  if (citations.length === 0) return null

  const activeLabel =
    selectedJournal ||
    QUICK_STYLES.find((s) => s.id === selectedStyleId)?.label ||
    selectedStyleId ||
    t('bibliographyStudio.chooseStyle')

  const selectFilter = (filter: OutputListFilter) => {
    if (filter === 'all') {
      clearRaqimListFilter()
    } else {
      // Update filter without forcing the side drawer open
      useShellStore.setState({ raqimListFilter: filter })
    }
    if (viewMode !== 'cards') setViewMode('cards')
  }

  const countFor = (filter: OutputListFilter): number | null => {
    if (filter === 'all') return citations.length
    if (filter === 'issues') return new Set(issues.map((i) => i.citationId)).size
    if (filter === 'duplicates') return duplicates.length
    if (filter === 'predatory') return predatoryFlags.length
    return null
  }

  return (
    <div className="relative shrink-0 border-t border-border bg-surface-elevated px-4 py-2">
      {stylePickerOpen ? (
        <div
          role="dialog"
          aria-label={t('panels.targetStyle')}
          className="absolute bottom-full start-4 z-30 mb-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border bg-card shadow-md"
        >
          <div className="flex flex-wrap gap-1 border-b border-border bg-surface px-3 py-2">
            {QUICK_STYLES.map((style) => (
              <button
                key={style.id}
                type="button"
                onClick={() => {
                  void changeStyle(style.id)
                  setStylePickerOpen(false)
                }}
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                  selectedStyleId === style.id
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-surface-elevated text-muted-foreground hover:bg-accent hover:text-foreground'
                }`}
              >
                {style.label}
              </button>
            ))}
          </div>
          <div className="max-h-96 overflow-y-auto">
            <TargetSelector />
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Start: Style / Journal selector */}
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 max-w-[14rem] rounded-lg"
          onClick={() => setStylePickerOpen((v) => !v)}
        >
          <Icon icon={LuSlidersHorizontal} size={14} className="me-1.5 shrink-0" />
          <span className="truncate">{activeLabel}</span>
        </Button>

        {/* Center: Health Filter Pills + Cards / Preview toggle */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="hidden flex-wrap items-center gap-1 lg:flex">
            {HEALTH_FILTERS.map((key) => {
              const active = raqimListFilter === key && viewMode === 'cards'
              const count = countFor(key)
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => selectFilter(key)}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-surface text-muted-foreground hover:bg-accent hover:text-foreground'
                  }`}
                >
                  <span>{t(`outputPanel.filter.${key}`)}</span>
                  {count !== null && count > 0 ? (
                    <span className="font-mono text-[10px] opacity-80 tabular-nums">{count}</span>
                  ) : null}
                </button>
              )
            })}
          </div>

          <div
            role="group"
            aria-label={t('bibliographyStudio.viewModeAria')}
            className="inline-flex items-center rounded-lg bg-surface p-0.5"
          >
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                viewMode === 'cards'
                  ? 'bg-surface-elevated text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {t('bibliographyStudio.viewCards')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                viewMode === 'preview'
                  ? 'bg-surface-elevated text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {t('bibliographyStudio.viewPreview')}
            </button>
          </div>
        </div>

        {/* End: Copy Formatted + Export */}
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-8 rounded-lg"
            onClick={() => void copyFormattedBibliography()}
          >
            <Icon icon={LuCopy} size={14} className="me-1.5" />
            {t('bibliographyStudio.copyFormatted')}
          </Button>
          <DropdownMenu
            label={
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <Icon icon={LuDownload} size={14} />
                {t('toolbar.export')}
              </span>
            }
            align="end"
          >
            <DropdownMenuItem onSelect={() => void exportRis()}>
              {t('toolbar.exportRis', { defaultValue: 'Export RIS (.ris)' })}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void exportBibtex()}>
              {t('toolbar.exportBibtex', { defaultValue: 'Export BibTeX (.bib)' })}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void exportCslJson()}>
              {t('toolbar.exportCslJson', { defaultValue: 'Export CSL-JSON (.json)' })}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void exportBibliography('plain-text')}>
              {t('toolbar.exportOther', { defaultValue: 'Export plain text (.txt)' })}
            </DropdownMenuItem>
          </DropdownMenu>
        </div>
      </div>
    </div>
  )
}
