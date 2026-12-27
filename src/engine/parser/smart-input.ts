export type SmartInputKind = 'empty' | 'identifiers' | 'structured' | 'plain-text'

const DOI_LINE_RE = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?10\.\d{4,9}\/\S+$/i
const PMID_LINE_RE = /^(?:pmid:\s*)?\d{6,9}$/i
const PMCID_LINE_RE = /^(?:pmcid:\s*)?PMC\d{4,}$/i
const ARXIV_LINE_RE = /^(?:arxiv:\s*)?(?:\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z]{2})?\/\d{7}(?:v\d+)?)$/i
const ISBN_LINE_RE = /^(?:isbn(?:-1[03])?:\s*)?(?:97[89][-\s]?)?(?:\d[-\s]?){9}[\dX]$/i
const URL_LINE_RE = /^https?:\/\/\S+$/i

function isSingleIdentifierLine(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed || /\s/.test(trimmed.replace(/^(?:doi|pmid|pmcid|arxiv|isbn(?:-1[03])?):\s*/i, ''))) {
    return false
  }
  return (
    DOI_LINE_RE.test(trimmed) ||
    PMID_LINE_RE.test(trimmed) ||
    PMCID_LINE_RE.test(trimmed) ||
    ARXIV_LINE_RE.test(trimmed) ||
    ISBN_LINE_RE.test(trimmed) ||
    URL_LINE_RE.test(trimmed)
  )
}

/**
 * Classify input pasted into the single smart Bibliography Studio input bar
 * so DOIs/PMIDs/PMCIDs/arXiv/ISBNs/URLs route to online resolvers while
 * BibTeX/RIS/CSL-JSON and plain-text references route to the parser.
 */
export function classifySmartInput(raw: string): SmartInputKind {
  const trimmed = raw.trim()
  if (!trimmed) return 'empty'

  if (/^@[a-z]+\s*\{/i.test(trimmed)) return 'structured'
  if (/^TY\s{2}-\s/m.test(trimmed)) return 'structured'
  if ((trimmed.startsWith('[') || trimmed.startsWith('{')) && /"title"\s*:|"type"\s*:/i.test(trimmed)) {
    return 'structured'
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length > 0 && lines.every(isSingleIdentifierLine)) {
    return 'identifiers'
  }

  return 'plain-text'
}

export function splitSmartIdentifiers(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
}
