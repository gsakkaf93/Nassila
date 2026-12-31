import { useCallback, useRef } from 'react'
import {
  buildValidationStatuses,
  refreshDerivedCitationState,
  useCitationStore,
  type CitationStatus
} from '../stores/citation-store'
import { parseInput } from '../../engine/parser/index'
import { resolveIdentifier, batchResolve } from '../../engine/resolver/index'
import { validateCitations } from '../../engine/validator/index'
import { autocorrect, type CorrectionLog } from '../../engine/autocorrect/index'
import { detectStyle } from '../../engine/detector/index'
import { listBundledStyles } from '../../engine/formatter/styles'
import { mergeManuscriptRefsIntoCitations } from '../../engine/manuscript/bibliography-bridge'
import { verifyUnifiedRegistryWithPatches } from '../../engine/verifier/verify-and-apply'
import { applyVerificationMismatches } from '../../engine/verifier/apply-mismatches'
import { partitionMismatches } from '../../engine/verifier/mismatch-kind'
import { stripHtml } from '../../engine/shared/text'
import { applyPreprintUpgradeToCitation } from '../utils/tasnif-ui'
import type { CslItem, ExportFormat, InputFormat, ValidationIssue } from '../../engine/types'
import { MAX_VERIFICATION_ITEMS } from '../../shared/verification-limits'

const AVAILABLE_STYLES = listBundledStyles()

function inputFormatFromFileExtension(ext: string | undefined): InputFormat | undefined {
  if (ext === 'bib') return 'bibtex'
  if (ext === 'ris') return 'ris'
  if (ext === 'json') return 'csl-json'
  return undefined
}

export function useCitationEngine() {
  const verificationRequestIdRef = useRef(0)
  const verificationAbortRef = useRef<AbortController | null>(null)

  const abortInFlightVerification = useCallback(() => {
    verificationRequestIdRef.current += 1
    verificationAbortRef.current?.abort()
    verificationAbortRef.current = null
  }, [])

  const syncDerived = useCallback(
    (items: CslItem[], styleId: string | null, overrides?: { issues?: ValidationIssue[]; statuses?: Record<string, CitationStatus> }) => {
      const store = useCitationStore.getState()
      return refreshDerivedCitationState(
        items,
        styleId,
        (partial) => useCitationStore.setState(partial),
        store.dismissedPredatoryIds,
        { verificationMismatches: store.verificationMismatches, registryLayerByCitationId: store.registryLayerByCitationId },
        overrides
      )
    },
    []
  )

  const refreshVerification = useCallback(
    async (items: CslItem[]) => {
      const store = useCitationStore.getState()
      abortInFlightVerification()
      const requestId = verificationRequestIdRef.current
      if (store.networkStatus !== 'online' || items.length === 0) {
        store.setVerificationMismatches([])
        store.setRegistryLayers({})
        return
      }
      const controller = new AbortController()
      verificationAbortRef.current = controller
      try {
        const { nextCitations, remainingMismatches, layersByCitationId } =
          await verifyUnifiedRegistryWithPatches(items, MAX_VERIFICATION_ITEMS, controller.signal)
        if (controller.signal.aborted || requestId !== verificationRequestIdRef.current) return
        if (nextCitations.some((c, i) => c !== items[i])) {
          useCitationStore.getState().setCitations(nextCitations, 'accept-verification', 'Apply registry fields from verification')
          syncDerived(nextCitations, useCitationStore.getState().selectedStyleId)
        }
        const latest = useCitationStore.getState()
        const validIds = new Set(latest.citations.map((c) => c.id))
        const nextLayers: typeof store.registryLayerByCitationId = {}
        for (const [id, snap] of Object.entries(latest.registryLayerByCitationId)) {
          if (validIds.has(id)) nextLayers[id] = snap
        }
        for (const [id, snap] of Object.entries(layersByCitationId)) {
          if (validIds.has(id)) nextLayers[id] = snap
        }
        latest.setRegistryLayers(nextLayers)
        latest.setVerificationMismatches(remainingMismatches.filter((m) => validIds.has(m.citationId)))
      } catch {
        if (!controller.signal.aborted && requestId === verificationRequestIdRef.current) {
          useCitationStore.getState().setVerificationMismatches([])
          useCitationStore.getState().setRegistryLayers({})
        }
      } finally {
        if (verificationAbortRef.current === controller) {
          verificationAbortRef.current = null
        }
      }
    },
    [abortInFlightVerification, syncDerived]
  )

  const applyDerivedState = useCallback(
    (items: CslItem[], styleId: string | null, overrides?: { issues?: ValidationIssue[]; statuses?: Record<string, CitationStatus> }) => {
      const issues = syncDerived(items, styleId, overrides)
      void refreshVerification(items)
      return issues
    },
    [refreshVerification, syncDerived]
  )

  const ingestItems = useCallback(
    (items: CslItem[]) => {
      if (items.length === 0) return
      useCitationStore.getState().addCitations(items)
      const latest = useCitationStore.getState()
      applyDerivedState(latest.citations, latest.selectedStyleId)
    },
    [applyDerivedState]
  )

  const processRawInput = useCallback(
    async (raw: string, format?: InputFormat) => {
      const result = await parseInput(raw, format)
      if (result.items.length > 0) {
        useCitationStore.getState().addCitations(result.items)
        const firstLine = raw.split('\n').find((l) => l.trim())
        if (firstLine) {
          const candidates = await detectStyle(firstLine)
          if (candidates.length > 0) useCitationStore.getState().setDetectedStyle(candidates[0])
        }
        const latest = useCitationStore.getState()
        applyDerivedState(latest.citations, latest.selectedStyleId)
      }
      return result
    },
    [applyDerivedState]
  )

  const ingestManuscriptReferenceItems = useCallback(
    (items: CslItem[], undoLabel = 'Import manuscript references') => {
      if (items.length === 0) return
      const store = useCitationStore.getState()
      const merged = mergeManuscriptRefsIntoCitations(store.citations, items)
      store.setCitations(merged, 'add-citations', undoLabel)
      applyDerivedState(merged, store.selectedStyleId)
    },
    [applyDerivedState]
  )

  const processFile = useCallback(
    async (filePath: string) => {
      const ext = filePath.split('.').pop()?.toLowerCase()
      if (ext === 'docx' || ext === 'pdf') {
        const buffer = await window.api?.readFileBinary(filePath)
        if (!buffer) return { items: [], errors: ['Could not read file'], format: ext }
        const { parseDocx, parsePdf } = await import('../../engine/parser/document')
        const result = ext === 'docx' ? await parseDocx(buffer) : await parsePdf(buffer)
        if (result.items.length > 0) ingestItems(result.items)
        return result
      }
      const content = await window.api?.readFile(filePath)
      if (!content) return { items: [], errors: ['Could not read file'], format: 'plain-text' as const }
      return processRawInput(content, inputFormatFromFileExtension(ext))
    },
    [ingestItems, processRawInput]
  )

  const resolveId = useCallback(
    async (input: string) => {
      const item = await resolveIdentifier(input)
      if (item) ingestItems([item])
      return item
    },
    [ingestItems]
  )

  const batchResolveIds = useCallback(
    async (inputs: string[]) => {
      const items = (await batchResolve(inputs)).filter((r): r is CslItem => r !== null)
      if (items.length > 0) ingestItems(items)
      return items
    },
    [ingestItems]
  )

  const changeStyle = useCallback(
    async (styleId: string) => {
      const store = useCitationStore.getState()
      store.setSelectedStyle(styleId)
      store.addRecentStyle(styleId)
      applyDerivedState(store.citations, styleId)
    },
    [applyDerivedState]
  )

  const clearStyleTarget = useCallback(() => {
    const store = useCitationStore.getState()
    store.setStyleTargetMode(null)
    store.setSelectedJournal(null)
    store.setSelectedStyle(null)
    applyDerivedState(store.citations, null)
  }, [applyDerivedState])

  const commitCitations = useCallback(
    (nextItems: CslItem[], action: 'autocorrect' | 'accept-verification', label: string) => {
      const latest = useCitationStore.getState()
      latest.setCitations(nextItems, action, label)
      const issues = validateCitations(nextItems, latest.selectedStyleId ?? undefined)
      applyDerivedState(nextItems, latest.selectedStyleId, { issues, statuses: buildValidationStatuses(nextItems, issues) })
    },
    [applyDerivedState]
  )

  const patchSingleCitation = useCallback(
    (citationId: string, replacement: CslItem, undoLabel: string) => {
      const nextItems = useCitationStore.getState().citations.map((item) => (item.id === citationId ? replacement : item))
      commitCitations(nextItems, 'autocorrect', undoLabel)
    },
    [commitCitations]
  )

  const runAutocorrect = useCallback(
    async (useOnline = true, options?: { skipVerification?: boolean }) => {
      const store = useCitationStore.getState()
      if (useOnline) {
        // Cancel any background verification from initial import before running online enhance.
        abortInFlightVerification()
      }
      const preIssues = validateCitations(store.citations, store.selectedStyleId ?? undefined)
      const preCount = new Map<string, number>()
      for (const issue of preIssues) preCount.set(issue.citationId, (preCount.get(issue.citationId) ?? 0) + 1)

      const { corrected, log } = autocorrect(store.citations, preIssues, store.selectedStyleId ?? undefined)
      let allCorrected = corrected
      const allLog = [...log]
      if (useCitationStore.getState().citations.length === 0) return allLog

      if (useOnline && store.networkStatus === 'online') {
        const { enhanceCitationsOnline } = await import('../../engine/autocorrect/enhance')
        const { enhanced, log: onlineLog } = await enhanceCitationsOnline(allCorrected, undefined, {
          shouldAbort: () => useCitationStore.getState().citations.length === 0
        })
        allCorrected = enhanced
        allLog.push(...onlineLog)
      }
      if (useCitationStore.getState().citations.length === 0) return allLog

      const pendingMismatches = useCitationStore.getState().verificationMismatches
      if (pendingMismatches.length > 0) {
        const { cosmetic } = partitionMismatches(allCorrected, pendingMismatches)
        if (cosmetic.length > 0) allCorrected = applyVerificationMismatches(allCorrected, cosmetic)
      }

      const latest = useCitationStore.getState()
      latest.setCitations(allCorrected, 'autocorrect', `Autocorrect ${allLog.length} fix(es)`)
      const postIssues = validateCitations(allCorrected, latest.selectedStyleId ?? undefined)
      const postCount = new Map<string, number>()
      for (const issue of postIssues) postCount.set(issue.citationId, (postCount.get(issue.citationId) ?? 0) + 1)

      const statuses: Record<string, CitationStatus> = {}
      for (const item of allCorrected) {
        const had = preCount.get(item.id) ?? 0
        const has = postCount.get(item.id) ?? 0
        statuses[item.id] = has === 0 ? 'fixed' : had > has ? 'partially-fixed' : 'has-issues'
      }
      if (options?.skipVerification) {
        syncDerived(allCorrected, latest.selectedStyleId, { issues: postIssues, statuses })
      } else {
        applyDerivedState(allCorrected, latest.selectedStyleId, { issues: postIssues, statuses })
      }
      return allLog
    },
    [abortInFlightVerification, applyDerivedState, syncDerived]
  )

  const cleanAndVerifyAll = useCallback(
    async (onStage?: (stage: 'duplicates' | 'autocorrect' | 'dois' | 'verify') => void) => {
      const initial = useCitationStore.getState()
      const total = initial.citations.length
      if (total === 0) {
        return {
          total: 0,
          autocorrected: 0,
          doisFound: 0,
          verified: 0,
          mismatches: 0,
          duplicates: 0,
          offline: initial.networkStatus !== 'online'
        }
      }
      const beforeDois = initial.citations.filter((c) => Boolean(c.DOI?.trim())).length
      const online = initial.networkStatus === 'online'

      // 1. Detect duplicate clusters (never auto-deletes)
      onStage?.('duplicates')
      initial.refreshDuplicatesAndPredatory()
      const duplicates = useCitationStore.getState().duplicates.length

      // 2. Deterministic autocorrect (+ online metadata & missing-DOI pass when online)
      // Skip fire-and-forget background verification here so step 3 runs ONE clean pass.
      onStage?.('autocorrect')
      const preLog = await runAutocorrect(online, { skipVerification: true })
      if (online) onStage?.('dois')
      const afterCitations = useCitationStore.getState().citations

      // 3. Registry verify (awaited explicitly so caller toast has final counts + backfilled DOIs/journals)
      let verified = 0
      let mismatches = useCitationStore.getState().verificationMismatches.length
      if (online && afterCitations.length > 0) {
        onStage?.('verify')
        await refreshVerification(afterCitations)
        verified = Math.min(afterCitations.length, MAX_VERIFICATION_ITEMS)
        mismatches = useCitationStore.getState().verificationMismatches.length
      }

      const finalCitations = useCitationStore.getState().citations
      const afterDois = finalCitations.filter((c) => Boolean(c.DOI?.trim())).length
      const doisFound = Math.max(0, afterDois - beforeDois)

      return {
        total: finalCitations.length,
        autocorrected: preLog.length,
        doisFound,
        verified,
        mismatches,
        duplicates,
        offline: !online
      }
    },
    [refreshVerification, runAutocorrect]
  )

  const findMissingDoi = useCallback(
    async (citationId: string): Promise<CorrectionLog[]> => {
      const store = useCitationStore.getState()
      if (store.networkStatus !== 'online') return []
      const target = store.citations.find((item) => item.id === citationId)
      if (!target || target.DOI) return []
      const { enhanceCitationsOnline } = await import('../../engine/autocorrect/enhance')
      const { enhanced, log } = await enhanceCitationsOnline([target])
      if (enhanced[0] && log.length > 0) patchSingleCitation(citationId, enhanced[0], 'Find missing DOI')
      return log
    },
    [patchSingleCitation]
  )

  const resolveDoiForCitation = useCallback(
    async (citationId: string): Promise<CorrectionLog[]> => {
      const store = useCitationStore.getState()
      if (store.networkStatus !== 'online') return []
      const target = store.citations.find((item) => item.id === citationId)
      if (!target?.title?.trim()) return []
      const { resolveDoiForTitle } = await import('../../engine/autocorrect/enhance')
      const result = await resolveDoiForTitle(target)
      if (!result) return []
      patchSingleCitation(citationId, result.item, 'Resolve DOI for title')
      return result.log
    },
    [patchSingleCitation]
  )

  const applyRegistryTitleForMismatch = useCallback(
    async (citationId: string, mismatchId: string) => {
      const store = useCitationStore.getState()
      const mismatch = store.verificationMismatches.find((m) => m.id === mismatchId && m.citationId === citationId && m.field === 'title')
      if (!mismatch) return
      const nextItems = applyVerificationMismatches(store.citations, [mismatch], { applyConflictingTitlePatch: true })
      commitCitations(nextItems, 'accept-verification', 'Apply registry title')
    },
    [commitCitations]
  )

  const applyPreprintUpgrade = useCallback(
    (citationId: string) => {
      const store = useCitationStore.getState()
      const target = store.citations.find((item) => item.id === citationId)
      const suggestion = store.registryLayerByCitationId[citationId]?.preprintUpgrade
      if (!target || !suggestion) return false
      const upgraded = applyPreprintUpgradeToCitation(target, suggestion)
      const nextItems = store.citations.map((item) => (item.id === citationId ? upgraded : item))
      const prevLayer = store.registryLayerByCitationId[citationId]
      if (prevLayer) {
        const nextLayers = { ...store.registryLayerByCitationId }
        const rest = { ...prevLayer }
        delete rest.preprintUpgrade
        nextLayers[citationId] = rest
        store.setRegistryLayers(nextLayers)
      }
      commitCitations(nextItems, 'accept-verification', 'Apply published version for preprint')
      return true
    },
    [commitCitations]
  )

  const importFiles = useCallback(
    async (filePaths: string[]) => {
      let totalItems = 0
      const errors: string[] = []
      for (const filePath of filePaths) {
        const result = await processFile(filePath)
        const name = filePath.split(/[/\\]/).pop() ?? filePath
        if (!result) {
          errors.push(`Could not read ${name}`)
          continue
        }
        totalItems += result.items.length
        if (result.errors.length > 0) errors.push(...result.errors)
        if (result.items.length === 0 && result.errors.length === 0) errors.push(`No citations found in ${name}`)
      }
      return { totalItems, errors, fileCount: filePaths.length }
    },
    [processFile]
  )

  const exportCitations = useCallback(async (format: ExportFormat): Promise<string> => {
    const store = useCitationStore.getState()
    const items = store.citations
    if (format === 'bibtex') return (await import('../../engine/formatter/bibtex-export')).formatBibtex(items)
    if (format === 'csl-json') return JSON.stringify(items, null, 2)
    if (format === 'plain-text' || format === 'clipboard') {
      const formatted = stripHtml(store.formattedBibliography)
      if (formatted) return formatted
      return items
        .map((item, idx) => {
          const authors = (item.author ?? []).map((a) => a.literal ?? [a.family, a.given].filter(Boolean).join(', ')).filter(Boolean).join('; ')
          const year = item.issued?.['date-parts']?.[0]?.[0]
          const parts = [authors, year ? `(${year})` : '', item.title ?? item.id, item['container-title'] ?? '', item.DOI ? `https://doi.org/${item.DOI}` : item.URL ?? ''].filter(Boolean)
          return `${idx + 1}. ${parts.join('. ')}`
        })
        .join('\n')
    }
    return (await import('../../engine/formatter/ris-export')).formatRis(items)
  }, [])

  return {
    processRawInput,
    processFile,
    ingestItems,
    ingestManuscriptReferenceItems,
    importFiles,
    resolveId,
    batchResolveIds,
    changeStyle,
    clearStyleTarget,
    runAutocorrect,
    cleanAndVerifyAll,
    findMissingDoi,
    resolveDoiForCitation,
    applyRegistryTitleForMismatch,
    applyPreprintUpgrade,
    refreshVerification,
    exportCitations,
    availableStyles: AVAILABLE_STYLES
  }
}
