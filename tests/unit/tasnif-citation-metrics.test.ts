import { describe, expect, it } from 'vitest'
import type { CslItem } from '../../src/engine/types'
import {
  computeCitationAge,
  computeSelfCitationAndConcentration
} from '../../src/engine/tasnif/citation-metrics'

function makeRef(id: string, overrides: Partial<CslItem> = {}): CslItem {
  return {
    id,
    type: 'article-journal',
    title: `Reference ${id}`,
    ...overrides
  }
}

describe('tasnif citation age metrics', () => {
  it('computes Price Index, buckets, median age, and isolates Hijri and undated refs', () => {
    const refs: CslItem[] = [
      makeRef('1', { issued: { 'date-parts': [[2025]] } }), // age 1
      makeRef('2', { issued: { 'date-parts': [[2021]] } }), // age 5 (within 5y)
      makeRef('3', { issued: { 'date-parts': [[2016]] } }), // age 10 (within 10y)
      makeRef('4', { issued: { 'date-parts': [[2010]] } }), // age 16 (> 10y)
      makeRef('h1', { issued: { 'date-parts': [[1445]], raw: '1445 هـ' } }),
      makeRef('h2', { issued: { raw: '١٤٤٢ هـ' } }),
      makeRef('h3', { issued: { 'date-parts': [[1401]], raw: '1401 AH' } }),
      makeRef('u1'),
      makeRef('u2', { issued: { 'date-parts': [[2099]] } }) // invalid future typo
    ]

    const report = computeCitationAge(refs, { referenceYear: 2026 })

    expect(report.total).toBe(9)
    expect(report.datedCount).toBe(4)
    expect(report.hijriCount).toBe(3)
    expect(report.undatedCount).toBe(2)
    expect(report.oldestYear).toBe(2010)
    expect(report.newestYear).toBe(2025)
    // Sorted ages: [1, 5, 10, 16] -> median = (5 + 10) / 2 = 7.5
    expect(report.medianAge).toBe(7.5)
    expect(report.within5Years).toEqual({ count: 2, pct: 50 })
    expect(report.within10Years).toEqual({ count: 3, pct: 75 })
    expect(report.olderThan10Years).toEqual({ count: 1, pct: 25 })
    // Guarded because datedCount < 10.
    expect(report.advisories).toHaveLength(0)
  })

  it('applies general, stem_clinical, and humanities_legal discipline profiles', () => {
    // 10 dated refs: 2 recent (20%), 6 older than 10y (60%), 2 mid-age (20%).
    const refs: CslItem[] = [
      makeRef('1', { issued: { 'date-parts': [[2025]] } }),
      makeRef('2', { issued: { 'date-parts': [[2024]] } }),
      makeRef('3', { issued: { 'date-parts': [[2019]] } }),
      makeRef('4', { issued: { 'date-parts': [[2018]] } }),
      makeRef('5', { issued: { 'date-parts': [[2014]] } }),
      makeRef('6', { issued: { 'date-parts': [[2013]] } }),
      makeRef('7', { issued: { 'date-parts': [[2012]] } }),
      makeRef('8', { issued: { 'date-parts': [[2011]] } }),
      makeRef('9', { issued: { 'date-parts': [[2010]] } }),
      makeRef('10', { issued: { 'date-parts': [[2009]] } })
    ]

    const general = computeCitationAge(refs, { referenceYear: 2026, profile: 'general' })
    expect(general.advisories).toHaveLength(1)
    expect(general.advisories[0]!.code).toBe('age-general-older-10y')
    expect(general.advisories[0]!.severity).toBe('info')

    const stem = computeCitationAge(refs, { referenceYear: 2026, profile: 'stem_clinical' })
    expect(stem.advisories.map((a) => a.code)).toEqual([
      'age-stem-low-recent',
      'age-stem-high-older-10y'
    ])
    expect(stem.advisories.every((a) => a.severity === 'warning')).toBe(true)

    const humanities = computeCitationAge(refs, { referenceYear: 2026, profile: 'humanities_legal' })
    expect(humanities.advisories).toHaveLength(0)
  })
})

describe('tasnif self-citation & concentration metrics', () => {
  it('guards small bibliographies (<10) with counts only and zero percentage warnings', () => {
    const refs: CslItem[] = [
      makeRef('1', { author: [{ family: 'Smith', given: 'John' }] }),
      makeRef('2', { author: [{ family: 'Smith', given: 'J. R.' }] }),
      makeRef('3', { author: [{ family: 'Smith', given: 'Rebecca' }] }) // different initial!
    ]

    const report = computeSelfCitationAndConcentration(refs, {
      manuscriptAuthors: ['John Smith']
    })

    expect(report.smallBibliography).toBe(true)
    expect(report.exactCount).toBe(2)
    expect(report.possibleCount).toBe(0)
    expect(report.exactPct).toBeNull()
    expect(report.level).toBe('info')
    expect(report.severity).toBe('info')
    expect(report.advisories).toHaveLength(0)
  })

  it('normalizes Arabic prefixes/diacritics and distinguishes exact vs surname-only matches', () => {
    const refs: CslItem[] = [
      makeRef('1', { author: [{ family: 'الغامدي', given: 'خالد' }] }),
      makeRef('2', { author: [{ family: 'غامدي', given: 'خ.' }] }),
      makeRef('3', { author: [{ family: 'الغامدي' }] }), // surname-only -> possible
      makeRef('4', { author: [{ family: 'الغامدي', given: 'أحمد' }] }), // different initial -> NO match
      makeRef('5', { author: [{ family: 'Al-Sayed', given: 'M.' }] }),
      makeRef('6', { author: [{ family: 'El-Sayed', given: 'Mona' }] }),
      makeRef('7', { author: [{ family: 'Sayed', given: 'Tariq' }] }), // different initial -> NO match
      makeRef('8', { author: [{ family: 'Other', given: 'A.' }] }),
      makeRef('9', { author: [{ family: 'Other', given: 'B.' }] }),
      makeRef('10', { author: [{ family: 'Other', given: 'C.' }] })
    ]

    const report = computeSelfCitationAndConcentration(refs, {
      manuscriptAuthors: ['خَالِد الغامدي', 'Sayed, M.']
    })

    // Exact: refs 1, 2, 5, 6 -> 4/10 = 40% (>25% -> high)
    // Possible: ref 3 -> 1
    // Non-matches: refs 4, 7
    expect(report.exactCount).toBe(4)
    expect(report.possibleCount).toBe(1)
    expect(report.exactPct).toBe(40)
    expect(report.level).toBe('high')
    expect(report.severity).toBe('warning')
    expect(report.advisories.some((a) => a.code === 'self-citation-high')).toBe(true)
  })

  it('classifies <15% as normal and 15-25% as elevated info', () => {
    const makeTen = (selfCount: number): CslItem[] =>
      Array.from({ length: 10 }, (_, idx) =>
        makeRef(`r${idx + 1}`, {
          author:
            idx < selfCount
              ? [{ family: 'Doe', given: 'Alice' }]
              : [{ family: `Author${idx}`, given: 'Z.' }]
        })
      )

    const normal = computeSelfCitationAndConcentration(makeTen(1), {
      manuscriptAuthors: ['Alice Doe']
    })
    expect(normal.exactPct).toBe(10)
    expect(normal.level).toBe('normal')
    expect(normal.advisories).toHaveLength(0)

    const elevated = computeSelfCitationAndConcentration(makeTen(2), {
      manuscriptAuthors: ['Alice Doe']
    })
    expect(elevated.exactPct).toBe(20)
    expect(elevated.level).toBe('elevated')
    expect(elevated.severity).toBe('info')
    expect(elevated.advisories[0]!.code).toBe('self-citation-elevated')
  })

  it('flags single-journal concentration only when >=15 journal refs, top >=5, and share >25%', () => {
    const makeRefs = (topCount: number, total: number): CslItem[] =>
      Array.from({ length: total }, (_, idx) =>
        makeRef(`j${idx + 1}`, {
          author: [{ family: idx < 3 ? 'Repeat' : `Solo${idx}`, given: 'A.' }],
          'container-title': idx < topCount ? 'The Journal Alpha' : `Journal ${idx}`
        })
      )

    // 14 journal refs -> guarded (below 15).
    const small = computeSelfCitationAndConcentration(makeRefs(6, 14))
    expect(small.totalJournalRefs).toBe(14)
    expect(small.advisories.some((a) => a.code === 'journal-concentration-high')).toBe(false)

    // 15 journal refs, top = 4 (26.7%) -> guarded (below 5).
    const lowCount = computeSelfCitationAndConcentration(makeRefs(4, 15))
    expect(lowCount.advisories.some((a) => a.code === 'journal-concentration-high')).toBe(false)

    // 15 journal refs, top = 5 (33.3%) -> advisory triggered!
    const high = computeSelfCitationAndConcentration(makeRefs(5, 15))
    expect(high.topJournal).toMatchObject({ count: 5, sharePct: 33.3 })
    expect(high.advisories.some((a) => a.code === 'journal-concentration-high')).toBe(true)
    expect(high.topAuthor).toMatchObject({ count: 3, sharePct: 20 })
  })
})
