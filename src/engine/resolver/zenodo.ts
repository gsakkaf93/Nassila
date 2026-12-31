import type { CslItem, CslItemType, CslName } from '../types'
import type { RaqimCandidateKind } from '../../shared/raqim-resolve'
import { fetchJsonOrNull } from '../network/http'

interface ZenodoCreator {
  name?: string
  orcid?: string
}

interface ZenodoRecord {
  id: number
  doi?: string
  conceptdoi?: string
  links?: { self_html?: string; doi?: string }
  metadata?: {
    title?: string
    creators?: ZenodoCreator[]
    publication_date?: string
    description?: string
    version?: string
    keywords?: string[]
    resource_type?: { type?: string; subtype?: string; title?: string }
  }
}

interface ZenodoSearchResponse {
  hits?: {
    hits?: ZenodoRecord[]
  }
}

/** Extract a numeric Zenodo record ID from a Zenodo URL or `10.5281/zenodo.{id}` DOI. */
export function parseZenodoUrlOrDoi(raw: string): string | null {
  const trimmed = raw.trim()
  const doiMatch = trimmed.match(/(?:doi\.org\/|doi:\s*)?10\.5281\/zenodo\.(\d+)/i)
  if (doiMatch?.[1]) return doiMatch[1]
  try {
    const url = new URL(trimmed)
    if (!/(?:^|\.)zenodo\.org$/i.test(url.hostname)) return null
    const pathMatch = url.pathname.match(/^\/(?:records?|deposit)\/(\d+)(?:\/|$)/i)
    if (pathMatch?.[1]) return pathMatch[1]
  } catch {
    return null
  }
  return null
}

function classifyZenodoKind(record: ZenodoRecord): { kind: RaqimCandidateKind; itemType: CslItemType } {
  const rType = record.metadata?.resource_type?.type?.toLowerCase() ?? ''
  const sub = record.metadata?.resource_type?.subtype?.toLowerCase() ?? ''
  const kwText = [
    ...(record.metadata?.keywords ?? []),
    record.metadata?.title ?? ''
  ]
    .join(' ')
    .toLowerCase()

  if (rType === 'dataset') return { kind: 'dataset', itemType: 'dataset' }
  if (rType === 'software') return { kind: 'software_release', itemType: 'software' }
  if (rType === 'model' || /\b(?:weights|gguf|checkpoint|model card|language model|llm)\b/.test(kwText)) {
    return { kind: 'model_card', itemType: 'software' }
  }
  if (rType === 'publication') {
    if (sub === 'report' || sub === 'workingpaper' || sub === 'technicalnote') {
      return { kind: 'scholarly_report', itemType: 'report' }
    }
    return { kind: 'artifact_citation', itemType: 'article' }
  }
  return { kind: 'artifact_citation', itemType: 'document' }
}

function parseCreatorName(creator: ZenodoCreator): CslName | null {
  const name = creator.name?.trim()
  if (!name) return null
  if (name.includes(',')) {
    const [family, ...rest] = name.split(',')
    const given = rest.join(',').trim()
    return {
      family: family!.trim(),
      ...(given ? { given } : {})
    }
  }
  const parts = name.split(/\s+/)
  if (parts.length >= 2) {
    return { family: parts[parts.length - 1]!, given: parts.slice(0, -1).join(' ') }
  }
  return { literal: name }
}

function mapZenodoRecord(record: ZenodoRecord): { item: CslItem; kind: RaqimCandidateKind } {
  const meta = record.metadata ?? {}
  const { kind, itemType } = classifyZenodoKind(record)
  const authors = (meta.creators ?? [])
    .map(parseCreatorName)
    .filter((a): a is CslName => a !== null)
  const pubDate = meta.publication_date?.trim()
  const yearMatch = pubDate?.match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/)
  const issued = yearMatch
    ? {
        'date-parts': [
          [
            Number.parseInt(yearMatch[1]!, 10),
            ...(yearMatch[2] ? [Number.parseInt(yearMatch[2], 10)] : []),
            ...(yearMatch[3] ? [Number.parseInt(yearMatch[3], 10)] : [])
          ]
        ]
      }
    : undefined

  return {
    kind,
    item: {
      id: `zenodo-${record.id}`,
      type: itemType,
      title: meta.title?.trim() || `Zenodo record ${record.id}`,
      ...(authors.length > 0 ? { author: authors } : {}),
      ...(record.doi ? { DOI: record.doi } : {}),
      ...(meta.version ? { version: meta.version } : {}),
      publisher: 'Zenodo',
      URL: record.links?.self_html ?? `https://zenodo.org/records/${record.id}`,
      ...(issued ? { issued } : {})
    }
  }
}

const ZENODO_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'Nassila/3.2 (mailto:nassila-app@users.noreply.github.com)'
}

export async function resolveZenodoRecord(
  recordId: string
): Promise<{ item: CslItem; kind: RaqimCandidateKind } | null> {
  if (!/^\d+$/.test(recordId)) return null
  const data = await fetchJsonOrNull<ZenodoRecord>(
    `https://zenodo.org/api/records/${recordId}`,
    { headers: ZENODO_HEADERS }
  )
  if (!data?.id) return null
  return mapZenodoRecord(data)
}

export async function searchZenodoRecords(
  query: string,
  limit = 4
): Promise<Array<{ item: CslItem; kind: RaqimCandidateKind }>> {
  const trimmed = query.trim()
  if (trimmed.length < 3) return []
  const data = await fetchJsonOrNull<ZenodoSearchResponse>(
    `https://zenodo.org/api/records?q=${encodeURIComponent(trimmed)}&size=${Math.min(limit, 10)}`,
    { headers: { Accept: 'application/json' } }
  )
  return (data?.hits?.hits ?? []).map(mapZenodoRecord)
}
