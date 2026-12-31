import type { CslItem, CslName } from '../types'
import { fetchWithPolicy, readTextResponse } from '../network/http'
import { stripHtml } from '../shared/text'
import { resolveDataCiteDoi } from './datacite'

const ARXIV_ATOM_API = 'https://export.arxiv.org/api/query'
const NEW_STYLE_RE = /^(\d{4}\.\d{4,5})(v\d+)?$/i
const OLD_STYLE_RE = /^([a-z-]+(?:\.[a-z]{2})?\/\d{7})(v\d+)?$/i

export interface ParsedArxivId {
  id: string
  baseId: string
  version?: string
  doi: string
}

/** Parse arXiv IDs from URLs, `arXiv:...`, DataCite `10.48550/arXiv.*`, or bare IDs (`1706.03762`, `cs.CL/0101001`). */
export function parseArxivId(raw: string): ParsedArxivId | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const fromUrl = trimmed.match(
    /arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(v\d+)?(?:\.pdf)?(?:[?#]|$)/i
  )
  if (fromUrl?.[1]) {
    const baseId = fromUrl[1]
    const version = fromUrl[2]?.toLowerCase()
    return { id: `${baseId}${version ?? ''}`, baseId, version, doi: `10.48550/arXiv.${baseId}` }
  }

  const fromDoi = trimmed.match(
    /(?:^|doi\.org\/)10\.48550\/arxiv\.(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(v\d+)?$/i
  )
  if (fromDoi?.[1]) {
    const baseId = fromDoi[1]
    const version = fromDoi[2]?.toLowerCase()
    return { id: `${baseId}${version ?? ''}`, baseId, version, doi: `10.48550/arXiv.${baseId}` }
  }

  const stripped = trimmed.replace(/^arxiv:\s*/i, '').replace(/[.,;)\]]+$/, '').trim()
  const match = stripped.match(NEW_STYLE_RE) ?? stripped.match(OLD_STYLE_RE)
  if (!match?.[1]) return null

  const baseId = match[1]
  const version = match[2]?.toLowerCase()
  return { id: `${baseId}${version ?? ''}`, baseId, version, doi: `10.48550/arXiv.${baseId}` }
}

function parseAtomAuthor(name: string): CslName {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return { family: parts[parts.length - 1]!, given: parts.slice(0, -1).join(' ') }
  }
  return { literal: name.trim() }
}

function parseAtomEntry(entry: string, fallbackParsed?: ParsedArxivId): CslItem | null {
  const idRaw = entry.match(/<id>([\s\S]*?)<\/id>/i)?.[1]?.trim() ?? ''
  const parsed = fallbackParsed ?? parseArxivId(idRaw)
  if (!parsed) return null

  const titleRaw = entry.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
  const title = titleRaw ? stripHtml(titleRaw).replace(/\s+/g, ' ').trim() : undefined
  if (!title || /^error$/i.test(title)) return null

  const authors: CslName[] = []
  const authorRe = /<author>\s*<name>([\s\S]*?)<\/name>/gi
  let m: RegExpExecArray | null
  while ((m = authorRe.exec(entry)) !== null) {
    const name = stripHtml(m[1] ?? '').trim()
    if (name) authors.push(parseAtomAuthor(name))
  }

  const published = entry.match(/<published>(\d{4})-/i)?.[1]
  const year = published ? Number.parseInt(published, 10) : undefined
  const summaryRaw = entry.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i)?.[1]
  const abstract = summaryRaw ? stripHtml(summaryRaw).replace(/\s+/g, ' ').trim() : undefined
  const journalRefRaw = entry.match(/<arxiv:journal_ref[^>]*>([\s\S]*?)<\/arxiv:journal_ref>/i)?.[1]
  const journalRef = journalRefRaw ? stripHtml(journalRefRaw).replace(/\s+/g, ' ').trim() : undefined
  const linkedDoiRaw = entry.match(/<arxiv:doi[^>]*>([\s\S]*?)<\/arxiv:doi>/i)?.[1]
  const linkedDoi = linkedDoiRaw ? stripHtml(linkedDoiRaw).trim() : undefined

  return {
    id: `arxiv-${parsed.baseId.replace(/[^a-zA-Z0-9]/g, '-')}`,
    type: linkedDoi ? 'article-journal' : 'article',
    ...(linkedDoi ? {} : { genre: 'Preprint' }),
    title,
    author: authors,
    DOI: linkedDoi || parsed.doi,
    URL: `https://arxiv.org/abs/${parsed.id}`,
    publisher: 'arXiv',
    'container-title': journalRef || 'arXiv',
    ...(parsed.version ? { version: parsed.version } : {}),
    ...(year && Number.isFinite(year) ? { issued: { 'date-parts': [[year]] } } : {}),
    ...(abstract ? { abstract } : {}),
    _sourceFormat: 'doi',
    _parseConfidence: 0.92
  }
}

function parseArxivAtomXml(xml: string, parsed: ParsedArxivId): CslItem | null {
  const entryMatch = xml.match(/<entry>([\s\S]*?)<\/entry>/i)
  if (!entryMatch?.[1]) return null
  return parseAtomEntry(entryMatch[1], parsed)
}

/** Search arXiv Atom API by title (+ optional first-author family) for CS/AI/ML preprints & papers. */
export async function searchArxivByTitle(
  title: string,
  authorFamily?: string,
  maxResults = 5
): Promise<CslItem[]> {
  const cleanedTitle = title
    .replace(/\s+(?:19|20)\d{2}\.?$/, '')
    .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleanedTitle.length < 10) return []

  const terms = [`ti:"${cleanedTitle}"`]
  const cleanedAuthor = authorFamily
    ?.replace(/[^\p{L}\s-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleanedAuthor && cleanedAuthor.length >= 2) {
    terms.push(`au:${cleanedAuthor.split(/\s+/)[0]}`)
  }

  const runQuery = async (searchQuery: string): Promise<CslItem[]> => {
    try {
      const url = `${ARXIV_ATOM_API}?search_query=${encodeURIComponent(searchQuery)}&max_results=${maxResults}`
      const response = await fetchWithPolicy(url, {
        headers: { Accept: 'application/atom+xml, application/xml, text/xml' }
      })
      if (!response.ok) return []
      const xml = await readTextResponse(response, { maxBytes: 512 * 1024 })
      const entries: CslItem[] = []
      const entryRe = /<entry>([\s\S]*?)<\/entry>/gi
      let m: RegExpExecArray | null
      while ((m = entryRe.exec(xml)) !== null) {
        const parsed = parseAtomEntry(m[1] ?? '')
        if (parsed) entries.push(parsed)
      }
      return entries
    } catch {
      return []
    }
  }

  const exact = await runQuery(terms.join(' AND '))
  if (exact.length > 0) return exact

  // Fallback: unquoted top title tokens when subtitle/hyphenation differs slightly
  const topWords = cleanedTitle
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .slice(0, 7)
  if (topWords.length < 3) return []
  const relaxed = topWords.map((w) => `ti:${w}`).join(' AND ')
  const withAuthor = cleanedAuthor && cleanedAuthor.length >= 2
    ? `${relaxed} AND au:${cleanedAuthor.split(/\s+/)[0]}`
    : relaxed
  return runQuery(withAuthor)
}

/** Resolve an arXiv identifier via DataCite (`10.48550/arXiv.*`) with arXiv Atom XML fallback. */
export async function resolveArxiv(input: string): Promise<CslItem | null> {
  const parsed = parseArxivId(input)
  if (!parsed) return null

  const datacite = await resolveDataCiteDoi(parsed.doi)
  if (datacite) {
    return {
      ...datacite,
      type: datacite.type === 'document' ? 'article' : datacite.type,
      genre: datacite.genre ?? 'Preprint',
      URL: datacite.URL ?? `https://arxiv.org/abs/${parsed.id}`,
      ...(parsed.version && !datacite.version ? { version: parsed.version } : {})
    }
  }

  try {
    const response = await fetchWithPolicy(
      `${ARXIV_ATOM_API}?id_list=${encodeURIComponent(parsed.id)}`,
      { headers: { Accept: 'application/atom+xml, application/xml, text/xml' } }
    )
    if (!response.ok) return null
    const xml = await readTextResponse(response, { maxBytes: 512 * 1024 })
    return parseArxivAtomXml(xml, parsed)
  } catch {
    return null
  }
}
