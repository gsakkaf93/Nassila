import type { AppMenuCommand } from './app-menu-commands'
import type { ManuscriptAuditPrefsV1 } from './manuscript-audit-prefs'
import type { AuditRunProvenance } from '../engine/manuscript/types'
import type { PredatoryList, PredatoryListMeta } from './predatory'
import type { LoadedSourceArtifact, MaktabExtractionResult, SourceArtifact, SourcePageBoundary } from './source-artifact'
import type { DocumentIr, IrOutlineItem } from '../engine/manuscript/ir-adapter'

export type ThemeMode = 'light' | 'dark' | 'system'
export type NetworkStatus = 'online' | 'offline'
export type LlmChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }
export type LlmConfig = { baseUrl: string; model: string }
export type StructureTemplate = { id: string; name: string; headings: Record<string, string[]> }

export type JournalSearchResult = {
  title: string
  publisher: string
  issn: string[]
  subjects: string[]
  totalDois: number
}

export interface NativeExtractionBundle {
  legacy: MaktabExtractionResult
  ir: DocumentIr
  bodyText?: string
  citationUtf16Spans?: [number, number][]
  outline?: IrOutlineItem[]
  pageProvenance?: PageProvenanceSummary
}

export interface MaktabOcrStatus {
  modelDir: string
  ortReady: boolean
  ortPath: string | null
  baseReady: boolean
  baseTotalBytes: number
  layoutReady: boolean
  layoutTotalBytes: number
  effectiveAutoMode: string | null
}

export interface MaktabOcrDownloadProgress {
  pack: string
  file: string
  completed: number
  total: number
  bytesDownloaded: number
  totalBytes?: number | null
}

export interface AppUpdateCheckResult {
  currentVersion: string
  latestVersion: string | null
  updateAvailable: boolean
  canAutoUpdate?: boolean
  installFlavor?: 'nsis' | 'msi' | 'portable' | string
  releaseUrl: string | null
  releaseNotes: string | null
  publishedAt: string | null
  status: 'up_to_date' | 'update_available' | 'error'
  error: string | null
}

export interface AppUpdateProgress {
  stage: 'downloading' | 'installing' | string
  bytesDownloaded: number
  totalBytes?: number | null
}

export interface AiRuntimeHardware {
  gpuName: string | null
  vramGb: number | null
  ramGb: number | null
  recommendedBackend: 'vulkan' | 'cpu' | string
}

export type AiComponentSource = 'managed' | 'linked' | 'missing'

export interface AiLinkedPaths {
  engineBin?: string | null
  sanadModel?: string | null
  embedModel?: string | null
}

export interface AiFolderScanResult {
  root: string | null
  engineBin: string | null
  engineBackend: string | null
  sanadModel: string | null
  sanadBytes: number
  embedModel: string | null
  embedBytes: number
}

export interface AiRuntimeStatus {
  runtimeDir: string
  llamaVersion: string
  engineReady: boolean
  engineBackend: string | null
  engineSource: AiComponentSource | string
  enginePath: string | null
  sanadModelReady: boolean
  sanadModelBytes: number
  sanadSource: AiComponentSource | string
  sanadModelPath: string | null
  embedModelReady: boolean
  embedModelBytes: number
  embedSource: AiComponentSource | string
  embedModelPath: string | null
  sanadRunning: boolean
  sanadUrl: string | null
  embedRunning: boolean
  embedUrl: string | null
  hardware: AiRuntimeHardware
}

export interface AiDownloadProgress {
  component: string
  stage: 'downloading' | 'extracting' | 'ready' | 'cancelled' | string
  bytesDownloaded: number
  totalBytes?: number | null
}

export interface AiEnsureStartedResult {
  sanadUrl: string | null
  embedUrl: string | null
}

export interface PdfExtractOptions {
  ocrEnabled?: boolean
  useLayoutPack?: boolean
  cacheSourceText?: boolean
}

export interface PageProvenanceSummary {
  pageCount: number
  digitalPages: number
  ocrPages: number
  lowConfidencePages: number[]
  tier: 'embedded' | 'ocr' | 'hybrid' | string
}

export interface DesktopApi {
  openFileDialog: (options?: {
    filters?: { name: string; extensions: string[] }[]
    multiSelections?: boolean
  }) => Promise<string[] | null>
  saveFileDialog: (options?: {
    defaultPath?: string
    filters?: { name: string; extensions: string[] }[]
  }) => Promise<string | null>
  readFile: (filePath: string) => Promise<string>
  readFileBinary: (filePath: string) => Promise<ArrayBuffer>
  writeFile: (filePath: string, content: string) => Promise<void>
  loadPresets: () => Promise<unknown[]>
  savePresets: (presets: unknown[]) => Promise<void>
  loadSettings: () => Promise<Record<string, unknown>>
  saveSettings: (settings: Record<string, unknown>) => Promise<void>
  getSystemTheme: () => Promise<'light' | 'dark'>
  setNativeTheme: (mode: ThemeMode) => Promise<void>
  onSystemThemeChanged: (callback: (theme: 'light' | 'dark') => void) => () => void
  onMenuCommand: (callback: (command: AppMenuCommand) => void) => () => void
  onCloseRequested: (callback: () => void) => () => void
  confirmClose: () => Promise<boolean>
  checkNetwork: (opts?: { reset?: boolean }) => Promise<NetworkStatus>
  unpaywall: (doi: string, email?: string) => Promise<unknown>
  europePmcJatsByPmcid: (pmcid: string) => Promise<{ source: 'europe_pmc'; url: string; jatsXml: string }>
  fetchOaUrl: (url: string) => Promise<{
    url: string
    contentType: string | null
    kind: string
    text?: string
    pdfBytes?: ArrayBuffer
    blocked?: boolean
    status?: number
  }>
  maktabExtractDocxPath: (filePath: string) => Promise<NativeExtractionBundle>
  maktabExtractDocxBytes: (bytes: ArrayBuffer) => Promise<NativeExtractionBundle>
  maktabExtractPdfPath: (filePath: string, options?: PdfExtractOptions) => Promise<NativeExtractionBundle>
  maktabExtractPdfBytes: (bytes: ArrayBuffer, options?: PdfExtractOptions) => Promise<NativeExtractionBundle>
  maktabAnalyzeText?: (text: string) => Promise<NativeExtractionBundle>
  maktabOcrStatus?: () => Promise<MaktabOcrStatus>
  maktabOcrDownloadPack?: (pack: 'base' | 'layout') => Promise<MaktabOcrStatus>
  maktabOcrRemoveLayoutPack?: () => Promise<MaktabOcrStatus>
  onMaktabOcrDownloadProgress?: (callback: (progress: MaktabOcrDownloadProgress) => void) => () => void
  maktabEmbedPing?: (embedUrl: string) => Promise<boolean>
  maktabClassifyHeadings?: (embedUrl: string, ir: DocumentIr) => Promise<{
    ir: DocumentIr
    report: Record<string, unknown>
    bodyText?: string
    citationUtf16Spans?: [number, number][]
    outline?: IrOutlineItem[]
  }>
  maktabResolveCrossScript?: (embedUrl: string, ir: DocumentIr) => Promise<{ ir: DocumentIr; report: Record<string, unknown> }>
  maktabRetrieveForSource?: (
    embedUrl: string,
    sourceHash: string,
    sourceText: string,
    pageBoundaries: SourcePageBoundary[] | undefined,
    query: string,
    maxExcerptChars?: number
  ) => Promise<{ excerpt: string; pageHint?: string; rankedHits: Record<string, unknown>[] }>
  attachSourcePdf: (filePath: string) => Promise<SourceArtifact>
  loadSourceArtifact?: (artifact: SourceArtifact) => Promise<LoadedSourceArtifact>
  scanPapersFolder: () => Promise<{
    root: string | null
    files: { path: string; name: string; sizeBytes: number }[]
  }>
  identifyPaperPdf: (filePath: string) => Promise<{ doi?: string; title?: string }>
  extractionCacheInfo: () => Promise<{ count: number; bytes: number }>
  clearExtractionCache: () => Promise<{ clearedCount: number; freedBytes: number }>
  isEncryptionAvailable: () => Promise<boolean>
  hasLlmKey: () => Promise<boolean>
  setLlmKey: (apiKey: string, options?: { allowShortPlaceholder?: boolean }) => Promise<void>
  clearLlmKey: () => Promise<void>
  llmChat: (config: LlmConfig, messages: LlmChatMessage[]) => Promise<string>
  loadManuscriptAuditPrefs: () => Promise<ManuscriptAuditPrefsV1>
  saveManuscriptAuditPrefs: (prefs: ManuscriptAuditPrefsV1) => Promise<void>
  auditTrailWrite?: (runId: string, content: string) => Promise<void>
  provenanceReadRecent?: () => Promise<AuditRunProvenance[]>
  provenancePersist?: (runId: string, provenance: AuditRunProvenance) => Promise<void>
  listTemplates: () => Promise<StructureTemplate[]>
  getAppAbout: () => Promise<{ name: string; version: string }>
  checkForUpdates?: () => Promise<AppUpdateCheckResult>
  installUpdate?: () => Promise<void>
  onUpdateDownloadProgress?: (callback: (progress: AppUpdateProgress) => void) => () => void
  openExternalUrl?: (url: string) => Promise<void>
  aiRuntimeStatus?: () => Promise<AiRuntimeStatus>
  aiRuntimeDownload?: (component: 'engine_vulkan' | 'engine_cpu' | 'sanad_7b' | 'embed_gemma' | 'all') => Promise<AiRuntimeStatus>
  aiRuntimeCancelDownload?: () => Promise<void>
  aiRuntimeStart?: (service: 'sanad' | 'embed' | 'all') => Promise<AiRuntimeStatus>
  aiRuntimeEnsureStarted?: (needSanad: boolean, needEmbed: boolean) => Promise<AiEnsureStartedResult>
  aiRuntimeStop?: (service?: 'sanad' | 'embed' | 'all') => Promise<AiRuntimeStatus>
  aiRuntimeRemove?: (component: 'engine' | 'sanad_7b' | 'embed_gemma' | 'all') => Promise<AiRuntimeStatus>
  aiRuntimePickAndLink?: (component: 'engine' | 'sanad_7b' | 'embed_gemma') => Promise<AiRuntimeStatus>
  aiRuntimeScanFolder?: () => Promise<AiFolderScanResult>
  aiRuntimeApplyLinks?: (links: AiLinkedPaths) => Promise<AiRuntimeStatus>
  aiRuntimeUnlink?: (component: 'engine' | 'sanad_7b' | 'embed_gemma' | 'all') => Promise<AiRuntimeStatus>
  onAiDownloadProgress?: (callback: (progress: AiDownloadProgress) => void) => () => void
  setMenuLocale: (locale: 'en' | 'ar') => Promise<void>
  notifyShow: (payload: { title: string; body: string }) => Promise<{ shown: boolean }>
  predatory: {
    getList: () => Promise<PredatoryList>
    getStatus: () => Promise<PredatoryListMeta>
  }
}

export type ElectronApi = DesktopApi
