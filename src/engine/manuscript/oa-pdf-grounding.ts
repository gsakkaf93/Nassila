import { sha256BytesHex } from '../crypto/sha256'
import type { MaktabExtractionResult, SourcePageBoundary } from '../../shared/source-artifact'
import type { EvidenceSnippet, L3Coverage } from './types'

export type OaPdfCoverage = Extract<
  L3Coverage,
  'full_text_oa_unpaywall' | 'full_text_oa_openalex' | 'full_text_oa_arxiv' | 'full_text_library_proxy'
>

export type OaPdfSnippetSource = Extract<
  EvidenceSnippet['source'],
  'unpaywall' | 'openalex' | 'arxiv' | 'library_proxy'
>

export type OaPdfFullTextSource = {
  kind: 'full_text'
  text: string
  coverage: OaPdfCoverage
  snippetSource: OaPdfSnippetSource
  url: string
  extractionTier: 'pdf_embedded_text' | 'pdf_ocr'
  sourceHash: string
  pageCount: number
  pageBoundaries?: SourcePageBoundary[]
}

type ExtractFn = (
  buffer: ArrayBuffer,
  options?: { mode?: 'auto' | 'embedded_only' | 'ocr_preferred'; ocrEnabled?: boolean; cacheSourceText?: boolean }
) => Promise<MaktabExtractionResult>

async function defaultNativeExtractPdf(
  buffer: ArrayBuffer,
  options?: { ocrEnabled?: boolean; cacheSourceText?: boolean }
): Promise<MaktabExtractionResult> {
  const api = (
    globalThis as {
      window?: {
        api?: {
          maktabExtractPdfBytes?: (
            b: ArrayBuffer,
            opts?: { ocrEnabled?: boolean; useLayoutPack?: boolean; cacheSourceText?: boolean }
          ) => Promise<{ legacy: MaktabExtractionResult }>
        }
      }
    }
  ).window?.api
  if (!api?.maktabExtractPdfBytes) {
    throw new Error('Native maktab-core PDF extractor is unavailable')
  }
  const bundle = await api.maktabExtractPdfBytes(buffer, {
    ocrEnabled: options?.ocrEnabled ?? true,
    cacheSourceText: options?.cacheSourceText ?? true
  })
  return bundle.legacy
}

export interface FullTextFromOaPdfOptions {
  coverage?: OaPdfCoverage
  snippetSource?: OaPdfSnippetSource
  ocrEnabled?: boolean
  cacheSourceText?: boolean
}

/**
 * Masdar Auto: turn fetched OA PDF bytes into full-text grounding input via native maktab-core,
 * preserving page boundaries, page count, and content SHA-256 for provenance chips & caching.
 */
export async function fullTextFromOaPdfBytes(
  pdfBytes: ArrayBuffer,
  url: string,
  extract: ExtractFn = defaultNativeExtractPdf,
  options: FullTextFromOaPdfOptions = {}
): Promise<OaPdfFullTextSource | null> {
  if (!pdfBytes?.byteLength) return null

  const extracted = await extract(pdfBytes, {
    mode: 'auto',
    ocrEnabled: options.ocrEnabled,
    cacheSourceText: options.cacheSourceText
  })
  const text = extracted.text.trim()
  if (!text) return null

  return {
    kind: 'full_text',
    text,
    coverage: options.coverage ?? 'full_text_oa_unpaywall',
    snippetSource: options.snippetSource ?? 'unpaywall',
    url,
    extractionTier: extracted.tier === 'ocr' ? 'pdf_ocr' : 'pdf_embedded_text',
    sourceHash: `sha256:${sha256BytesHex(new Uint8Array(pdfBytes))}`,
    pageCount: extracted.pageCount,
    ...(extracted.pageBoundaries?.length ? { pageBoundaries: extracted.pageBoundaries } : {})
  }
}
