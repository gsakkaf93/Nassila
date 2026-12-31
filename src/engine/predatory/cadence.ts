import type { PredatoryListMeta } from '../../shared/predatory'

export type PredatoryRefreshStatus = 'fresh' | 'due' | 'stale' | 'bundled_only'

export const PREDATORY_FRESH_MAX_DAYS = 30
export const PREDATORY_DUE_MAX_DAYS = 90

const MS_PER_DAY = 86_400_000

export type PredatoryCadenceInput = Partial<
  Pick<
    PredatoryListMeta,
    'origin' | 'fetchedAt' | 'lastCheckedAt' | 'version' | 'entryCount' | 'updateAvailablePending'
  >
>

export interface PredatoryListCadence {
  status: PredatoryRefreshStatus
  ageDays: number | null
  daysSinceLastCheck: number | null
  origin: PredatoryListMeta['origin']
  version: string | null
  entryCount: number | null
  fetchedAt: string | null
  lastCheckedAt: string | null
  updateAvailablePending: boolean
  needsRefresh: boolean
  summary: string
}

function parseTimestamp(iso?: string | null): number | null {
  if (!iso?.trim()) return null
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : null
}

function wholeDaysBetween(nowMs: number, pastMs: number): number {
  return Math.max(0, Math.floor((nowMs - pastMs) / MS_PER_DAY))
}

function formatSummary(status: PredatoryRefreshStatus, ageDays: number | null): string {
  switch (status) {
    case 'bundled_only':
      return 'Using bundled offline list (not yet refreshed)'
    case 'fresh':
      return ageDays === 0
        ? 'Updated today (fresh)'
        : ageDays === 1
          ? 'Updated 1 day ago (fresh)'
          : `Updated ${ageDays} days ago (fresh)`
    case 'due':
      return `Updated ${ageDays} days ago (refresh due)`
    case 'stale':
      return `Updated ${ageDays} days ago (stale — refresh recommended)`
  }
}

export function computePredatoryListCadence(
  meta: PredatoryCadenceInput,
  now: Date | number = Date.now()
): PredatoryListCadence {
  const nowMs = typeof now === 'number' ? now : now.getTime()
  const origin: PredatoryListMeta['origin'] =
    meta.origin === 'downloaded' ? 'downloaded' : 'bundled'
  const fetchedMs = parseTimestamp(meta.fetchedAt)
  const checkedMs = parseTimestamp(meta.lastCheckedAt)
  const daysSinceLastCheck = checkedMs !== null ? wholeDaysBetween(nowMs, checkedMs) : null

  let status: PredatoryRefreshStatus
  let ageDays: number | null

  if (origin === 'bundled' || fetchedMs === null) {
    status = 'bundled_only'
    ageDays = null
  } else {
    ageDays = wholeDaysBetween(nowMs, fetchedMs)
    if (ageDays <= PREDATORY_FRESH_MAX_DAYS) {
      status = 'fresh'
    } else if (ageDays <= PREDATORY_DUE_MAX_DAYS) {
      status = 'due'
    } else {
      status = 'stale'
    }
  }

  return {
    status,
    ageDays,
    daysSinceLastCheck,
    origin,
    version: meta.version ?? null,
    entryCount: typeof meta.entryCount === 'number' ? meta.entryCount : null,
    fetchedAt: meta.fetchedAt ?? null,
    lastCheckedAt: meta.lastCheckedAt ?? null,
    updateAvailablePending: Boolean(meta.updateAvailablePending),
    needsRefresh: status !== 'fresh',
    summary: formatSummary(status, ageDays)
  }
}
