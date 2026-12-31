import { describe, expect, it } from 'vitest'
import { computePredatoryListCadence } from '../../src/engine/predatory'
import { computePredatoryListCadence as tasnifReExport } from '../../src/engine/tasnif'

const NOW = Date.parse('2026-12-30T12:00:00Z')
const daysAgo = (days: number): string => new Date(NOW - days * 86_400_000).toISOString()

describe('tasnif predatory list refresh cadence', () => {
  it('re-exports identically from predatory and tasnif barrels', () => {
    expect(tasnifReExport).toBe(computePredatoryListCadence)
  })

  it('classifies bundled_only when origin is bundled or fetchedAt is missing', () => {
    const res = computePredatoryListCadence(
      { origin: 'bundled', fetchedAt: null, lastCheckedAt: daysAgo(2), version: 'v1', entryCount: 1200 },
      NOW
    )
    expect(res.status).toBe('bundled_only')
    expect(res.ageDays).toBeNull()
    expect(res.daysSinceLastCheck).toBe(2)
    expect(res.needsRefresh).toBe(true)
    expect(res.summary).toContain('bundled')

    const missingDate = computePredatoryListCadence({ origin: 'downloaded', fetchedAt: null }, NOW)
    expect(missingDate.status).toBe('bundled_only')
  })

  it('classifies fresh (<=30d), due (31-90d), and stale (>90d)', () => {
    expect(computePredatoryListCadence({ origin: 'downloaded', fetchedAt: daysAgo(0) }, NOW)).toMatchObject({
      status: 'fresh',
      ageDays: 0,
      needsRefresh: false
    })
    expect(computePredatoryListCadence({ origin: 'downloaded', fetchedAt: daysAgo(30) }, NOW)).toMatchObject({
      status: 'fresh',
      ageDays: 30,
      needsRefresh: false
    })
    expect(computePredatoryListCadence({ origin: 'downloaded', fetchedAt: daysAgo(31) }, NOW)).toMatchObject({
      status: 'due',
      ageDays: 31,
      needsRefresh: true
    })
    expect(computePredatoryListCadence({ origin: 'downloaded', fetchedAt: daysAgo(90) }, NOW)).toMatchObject({
      status: 'due',
      ageDays: 90,
      needsRefresh: true
    })
    expect(computePredatoryListCadence({ origin: 'downloaded', fetchedAt: daysAgo(91) }, NOW)).toMatchObject({
      status: 'stale',
      ageDays: 91,
      needsRefresh: true
    })
  })
})
