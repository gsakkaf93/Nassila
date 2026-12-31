import { cleanDoi } from '../shared/text'

export type RetractionStatus =
  | 'none'
  | 'retracted'
  | 'expression_of_concern'
  | 'correction'
  | 'withdrawn'

export type RetractionSource = 'crossref' | 'openalex' | 'combined'

export interface RetractionSignal {
  status: RetractionStatus
  source: RetractionSource
  noticeDoi?: string
  noticeDate?: string
  label?: string
  reason?: string
}

export interface CrossrefDateField {
  'date-parts'?: (number | string)[][]
  'date-time'?: string
  timestamp?: number
}

export interface CrossrefUpdateEntry {
  type?: string
  label?: string
  DOI?: string
  source?: string
  updated?: CrossrefDateField
}

export interface CrossrefRelationEntry {
  'id-type'?: string
  id?: string
  'asserted-by'?: string
}

export interface CrossrefRetractionMetadata {
  DOI?: string
  type?: string
  'update-to'?: CrossrefUpdateEntry[]
  'updated-by'?: CrossrefUpdateEntry[]
  relation?: Record<string, CrossrefRelationEntry[] | undefined>
}

export interface OpenAlexRetractionMetadata {
  is_retracted?: boolean | null
  is_pulled?: boolean | null
  doi?: string | null
}

export const RETRACTION_SEVERITY: Record<RetractionStatus, number> = {
  none: 0,
  correction: 1,
  expression_of_concern: 2,
  withdrawn: 3,
  retracted: 4
}

export function retractionSeverity(status: RetractionStatus): number {
  return RETRACTION_SEVERITY[status]
}

const RELATION_STATUS_MAP: Record<string, { status: RetractionStatus; label: string }> = {
  'is-retracted-by': { status: 'retracted', label: 'Retracted' },
  'has-retraction': { status: 'retracted', label: 'Retracted' },
  'is-withdrawn-by': { status: 'withdrawn', label: 'Withdrawn' },
  'has-withdrawal': { status: 'withdrawn', label: 'Withdrawn' },
  'has-expression-of-concern': {
    status: 'expression_of_concern',
    label: 'Expression of concern'
  },
  'is-subject-of-expression-of-concern': {
    status: 'expression_of_concern',
    label: 'Expression of concern'
  },
  'is-corrected-by': { status: 'correction', label: 'Correction' },
  'has-correction': { status: 'correction', label: 'Correction' },
  'has-erratum': { status: 'correction', label: 'Erratum' },
  'has-corrigendum': { status: 'correction', label: 'Corrigendum' }
}

function classifyUpdateToken(rawType?: string, rawLabel?: string): RetractionStatus {
  const combined = `${rawType ?? ''} ${rawLabel ?? ''}`
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  if (!combined) return 'none'

  if (/\bretract(?:ion|ed|ing)?\b/.test(combined)) {
    return 'retracted'
  }
  if (/\b(?:withdraw(?:n|al)?|remov(?:al|ed))\b/.test(combined)) {
    return 'withdrawn'
  }
  if (/\bexpression\s+of\s+concern\b/.test(combined)) {
    return 'expression_of_concern'
  }
  if (/\b(?:correction|corrected|erratum|corrigendum|addendum)\b/.test(combined)) {
    return 'correction'
  }
  return 'none'
}

function defaultLabelForStatus(status: RetractionStatus): string | undefined {
  switch (status) {
    case 'retracted':
      return 'Retracted'
    case 'withdrawn':
      return 'Withdrawn'
    case 'expression_of_concern':
      return 'Expression of concern'
    case 'correction':
      return 'Correction'
    case 'none':
      return undefined
  }
}

function formatCrossrefDate(field?: CrossrefDateField): string | undefined {
  if (!field) return undefined

  const parts = field['date-parts']?.[0]
  if (parts && parts.length > 0) {
    const year = Number(parts[0])
    if (Number.isFinite(year) && year > 0) {
      const month = parts[1] !== undefined ? Number(parts[1]) : undefined
      const day = parts[2] !== undefined ? Number(parts[2]) : undefined
      if (month !== undefined && Number.isFinite(month) && month >= 1 && month <= 12) {
        const mm = String(month).padStart(2, '0')
        if (day !== undefined && Number.isFinite(day) && day >= 1 && day <= 31) {
          return `${year}-${mm}-${String(day).padStart(2, '0')}`
        }
        return `${year}-${mm}`
      }
      return String(year)
    }
  }

  if (field['date-time']) {
    const match = field['date-time'].match(/^(\d{4}-\d{2}-\d{2})/)
    if (match?.[1]) return match[1]
    return field['date-time'].trim() || undefined
  }

  if (typeof field.timestamp === 'number' && Number.isFinite(field.timestamp)) {
    const iso = new Date(field.timestamp).toISOString()
    return iso.slice(0, 10)
  }

  return undefined
}

function extractRelationDoi(entry: CrossrefRelationEntry): string | undefined {
  const id = entry.id?.trim()
  if (!id) return undefined
  const idType = entry['id-type']?.toLowerCase().trim()
  if (idType === 'doi' || /^10\.\d{4,}\//i.test(cleanDoi(id))) {
    const cleaned = cleanDoi(id)
    return cleaned || undefined
  }
  return undefined
}

function pickHigherIntraSource(candidates: RetractionSignal[], source: RetractionSource): RetractionSignal {
  if (candidates.length === 0) {
    return { status: 'none', source }
  }

  let best = candidates[0]!
  for (let i = 1; i < candidates.length; i++) {
    const current = candidates[i]!
    const bestSev = retractionSeverity(best.status)
    const currSev = retractionSeverity(current.status)
    if (currSev > bestSev) {
      best = current
    } else if (currSev === bestSev) {
      // Prefer entries that carry a notice DOI or date when severity ties.
      const bestMeta = (best.noticeDoi ? 2 : 0) + (best.noticeDate ? 1 : 0)
      const currMeta = (current.noticeDoi ? 2 : 0) + (current.noticeDate ? 1 : 0)
      if (currMeta > bestMeta) {
        best = current
      }
    }
  }

  if (best.status === 'none') {
    return { status: 'none', source }
  }

  return {
    status: best.status,
    source,
    ...(best.noticeDoi ? { noticeDoi: best.noticeDoi } : {}),
    ...(best.noticeDate ? { noticeDate: best.noticeDate } : {}),
    ...(best.label ? { label: best.label } : {}),
    ...(best.reason ? { reason: best.reason } : {})
  }
}

export function parseCrossrefRetraction(
  work?: CrossrefRetractionMetadata | null
): RetractionSignal {
  if (!work) {
    return { status: 'none', source: 'crossref' }
  }

  const signals: RetractionSignal[] = []

  for (const entry of work['updated-by'] ?? []) {
    const status = classifyUpdateToken(entry.type, entry.label)
    if (status === 'none') continue
    const noticeDoi = entry.DOI ? cleanDoi(entry.DOI) || undefined : undefined
    const noticeDate = formatCrossrefDate(entry.updated)
    const label = entry.label?.trim() || defaultLabelForStatus(status)
    signals.push({
      status,
      source: 'crossref',
      ...(noticeDoi ? { noticeDoi } : {}),
      ...(noticeDate ? { noticeDate } : {}),
      ...(label ? { label } : {}),
      reason: `Crossref updated-by notice (${entry.type ?? label ?? status}).`
    })
  }

  for (const entry of work['update-to'] ?? []) {
    const status = classifyUpdateToken(entry.type, entry.label)
    if (status === 'none') continue
    const noticeDoi = entry.DOI ? cleanDoi(entry.DOI) || undefined : undefined
    const noticeDate = formatCrossrefDate(entry.updated)
    const label = entry.label?.trim() || defaultLabelForStatus(status)
    signals.push({
      status,
      source: 'crossref',
      ...(noticeDoi ? { noticeDoi } : {}),
      ...(noticeDate ? { noticeDate } : {}),
      ...(label ? { label } : {}),
      reason: `Crossref update-to notice (${entry.type ?? label ?? status}).`
    })
  }

  if (work.relation) {
    for (const [rawKey, entries] of Object.entries(work.relation)) {
      if (!entries || entries.length === 0) continue
      const key = rawKey.toLowerCase().trim().replace(/_/g, '-')
      const mapped = RELATION_STATUS_MAP[key]
      if (!mapped) continue
      const firstDoi = entries.map(extractRelationDoi).find((d): d is string => Boolean(d))
      signals.push({
        status: mapped.status,
        source: 'crossref',
        ...(firstDoi ? { noticeDoi: firstDoi } : {}),
        label: mapped.label,
        reason: `Crossref relation ${rawKey}.`
      })
    }
  }

  return pickHigherIntraSource(signals, 'crossref')
}

export function parseOpenAlexRetraction(
  work?: OpenAlexRetractionMetadata | null
): RetractionSignal {
  if (!work) {
    return { status: 'none', source: 'openalex' }
  }

  const retracted = work.is_retracted === true
  const pulled = work.is_pulled === true

  if (retracted && pulled) {
    return {
      status: 'retracted',
      source: 'openalex',
      label: 'Retracted',
      reason: 'OpenAlex reports this work as retracted (is_retracted=true) and pulled (is_pulled=true).'
    }
  }

  if (retracted) {
    return {
      status: 'retracted',
      source: 'openalex',
      label: 'Retracted',
      reason: 'OpenAlex reports this work as retracted (is_retracted=true).'
    }
  }

  if (pulled) {
    return {
      status: 'withdrawn',
      source: 'openalex',
      label: 'Pulled / Withdrawn',
      reason: 'OpenAlex reports this work as pulled (is_pulled=true).'
    }
  }

  return { status: 'none', source: 'openalex' }
}

export function mergeRetractionSignals(
  ...signals: Array<RetractionSignal | null | undefined>
): RetractionSignal {
  const present = signals.filter((s): s is RetractionSignal => Boolean(s))
  if (present.length === 0) {
    return { status: 'none', source: 'combined' }
  }

  const active = present.filter((s) => s.status !== 'none')
  if (active.length === 0) {
    const sources = new Set(present.map((s) => s.source))
    return {
      status: 'none',
      source: sources.size === 1 ? present[0]!.source : 'combined'
    }
  }

  // Sort highest severity first; break ties by richness of notice metadata.
  const ranked = [...active].sort((a, b) => {
    const sevDiff = retractionSeverity(b.status) - retractionSeverity(a.status)
    if (sevDiff !== 0) return sevDiff
    const metaA = (a.noticeDoi ? 2 : 0) + (a.noticeDate ? 1 : 0) + (a.label ? 1 : 0)
    const metaB = (b.noticeDoi ? 2 : 0) + (b.noticeDate ? 1 : 0) + (b.label ? 1 : 0)
    return metaB - metaA
  })

  const winner = ranked[0]!
  const activeSources = new Set(active.map((s) => s.source))
  const source: RetractionSource = activeSources.size > 1 ? 'combined' : winner.source

  // Enrich notice metadata from any matching-or-lower active signal only when missing on winner.
  const noticeDoi = winner.noticeDoi ?? ranked.find((s) => s.status === winner.status && s.noticeDoi)?.noticeDoi
  const noticeDate =
    winner.noticeDate ?? ranked.find((s) => s.status === winner.status && s.noticeDate)?.noticeDate
  const label = winner.label ?? defaultLabelForStatus(winner.status)

  const reasons = [...new Set(ranked.map((s) => s.reason).filter((r): r is string => Boolean(r)))]
  const reason = reasons.length > 0 ? reasons.join(' ') : undefined

  return {
    status: winner.status,
    source,
    ...(noticeDoi ? { noticeDoi } : {}),
    ...(noticeDate ? { noticeDate } : {}),
    ...(label ? { label } : {}),
    ...(reason ? { reason } : {})
  }
}

export function detectRetraction(input: {
  crossref?: CrossrefRetractionMetadata | null
  openalex?: OpenAlexRetractionMetadata | null
}): RetractionSignal {
  const cr = input.crossref ? parseCrossrefRetraction(input.crossref) : undefined
  const oa = input.openalex ? parseOpenAlexRetraction(input.openalex) : undefined
  return mergeRetractionSignals(cr, oa)
}
