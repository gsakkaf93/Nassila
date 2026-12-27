/** Local-only manuscript audit prefs (written under Electron userData). */
export type ManuscriptAuditPrefsV1 = {
  version: 1
  unpaywallEmail?: string
  llmEnabled?: boolean
  llmPresetId?: string
  llmBaseUrl?: string
  llmModel?: string
  selectedTemplateId?: string
  templateStrict?: boolean
  /** User dismissed the Sanad setup guide auto-prompt. */
  sanadSetupDismissed?: boolean
  /** Passage grounding test connection succeeded at least once. */
  sanadConnectionTested?: boolean
  /** Prefer OCR (tier B) when extracting PDFs — Enhanced OCR. */
  enhancedOcr?: boolean
  /** Optional local EmbeddingGemma-2 loopback server for headings, cross-script, and hybrid retrieval. */
  embedEnabled?: boolean
  embedBaseUrl?: string
  /** Auto-fetch open-access cited PDFs via OpenAlex, arXiv, and Unpaywall (Masdar Auto). */
  autoIngestCitedPdfs?: boolean
  /** Configurable HTTPS institutional library proxy prefixes (Ladder Step 4, no login webview). */
  libraryProxyPrefixes?: string[]
}
