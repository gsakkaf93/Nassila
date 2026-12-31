import { describe, expect, it } from 'vitest'
import {
  detectRetraction,
  mergeRetractionSignals,
  parseCrossrefRetraction,
  parseOpenAlexRetraction,
  retractionSeverity
} from '../../src/engine/tasnif/retraction'

describe('tasnif retraction detection', () => {
  it('orders retraction severities conservatively', () => {
    expect(retractionSeverity('retracted')).toBeGreaterThan(retractionSeverity('withdrawn'))
    expect(retractionSeverity('withdrawn')).toBeGreaterThan(retractionSeverity('expression_of_concern'))
    expect(retractionSeverity('expression_of_concern')).toBeGreaterThan(retractionSeverity('correction'))
    expect(retractionSeverity('correction')).toBeGreaterThan(retractionSeverity('none'))
  })

  it('parses Crossref updated-by retraction notice with DOI and formatted date', () => {
    const signal = parseCrossrefRetraction({
      DOI: '10.1000/orig',
      'updated-by': [
        {
          type: 'retraction',
          label: 'Retraction',
          DOI: 'https://doi.org/10.1000/retract-1',
          updated: { 'date-parts': [[2025, 3, 7]] }
        }
      ]
    })

    expect(signal).toMatchObject({
      status: 'retracted',
      source: 'crossref',
      noticeDoi: '10.1000/retract-1',
      noticeDate: '2025-03-07',
      label: 'Retraction'
    })
  })

  it('picks the highest-severity Crossref notice when correction and EoC are both present', () => {
    const signal = parseCrossrefRetraction({
      'updated-by': [
        { type: 'erratum', DOI: '10.1000/err-1', updated: { 'date-parts': [[2024, 1]] } },
        {
          type: 'expression_of_concern',
          label: 'Expression of Concern',
          DOI: '10.1000/eoc-1',
          updated: { 'date-time': '2025-05-12T10:00:00Z' }
        }
      ]
    })

    expect(signal.status).toBe('expression_of_concern')
    expect(signal.source).toBe('crossref')
    expect(signal.noticeDoi).toBe('10.1000/eoc-1')
    expect(signal.noticeDate).toBe('2025-05-12')
  })

  it('parses Crossref update-to for corrigendum and withdrawal', () => {
    const corr = parseCrossrefRetraction({
      'update-to': [{ type: 'corrigendum', DOI: '10.1000/corr' }]
    })
    expect(corr.status).toBe('correction')
    expect(corr.noticeDoi).toBe('10.1000/corr')

    const wd = parseCrossrefRetraction({
      'update-to': [{ type: 'withdrawal', label: 'Withdrawn preprint', DOI: '10.1000/wd' }]
    })
    expect(wd.status).toBe('withdrawn')
    expect(wd.noticeDoi).toBe('10.1000/wd')
  })

  it('parses Crossref relation keys is-retracted-by and has-expression-of-concern', () => {
    const retracted = parseCrossrefRetraction({
      relation: {
        'is-retracted-by': [{ 'id-type': 'doi', id: '10.1000/ret-rel' }]
      }
    })
    expect(retracted).toMatchObject({
      status: 'retracted',
      source: 'crossref',
      noticeDoi: '10.1000/ret-rel'
    })

    const eoc = parseCrossrefRetraction({
      relation: {
        'has-expression-of-concern': [{ 'id-type': 'doi', id: 'doi:10.1000/eoc-rel' }]
      }
    })
    expect(eoc).toMatchObject({
      status: 'expression_of_concern',
      source: 'crossref',
      noticeDoi: '10.1000/eoc-rel'
    })
  })

  it('distinguishes OpenAlex is_retracted vs is_pulled', () => {
    expect(parseOpenAlexRetraction({ is_retracted: true, is_pulled: false })).toMatchObject({
      status: 'retracted',
      source: 'openalex'
    })

    expect(parseOpenAlexRetraction({ is_retracted: false, is_pulled: true })).toMatchObject({
      status: 'withdrawn',
      source: 'openalex',
      label: 'Pulled / Withdrawn'
    })

    const both = parseOpenAlexRetraction({ is_retracted: true, is_pulled: true })
    expect(both.status).toBe('retracted')
    expect(both.source).toBe('openalex')
    expect(both.reason).toContain('is_retracted=true')
    expect(both.reason).toContain('is_pulled=true')

    expect(parseOpenAlexRetraction({ is_retracted: false, is_pulled: false })).toEqual({
      status: 'none',
      source: 'openalex'
    })
  })

  it('merges Crossref and OpenAlex signals into combined source preserving notice metadata', () => {
    const combined = detectRetraction({
      crossref: {
        'updated-by': [
          {
            type: 'retraction',
            DOI: '10.1000/notice',
            updated: { 'date-parts': [[2025, 8, 19]] }
          }
        ]
      },
      openalex: { is_retracted: true }
    })

    expect(combined.status).toBe('retracted')
    expect(combined.source).toBe('combined')
    expect(combined.noticeDoi).toBe('10.1000/notice')
    expect(combined.noticeDate).toBe('2025-08-19')
  })

  it('keeps single active source when only one registry reports an issue', () => {
    const merged = mergeRetractionSignals(
      { status: 'none', source: 'crossref' },
      { status: 'withdrawn', source: 'openalex', reason: 'Pulled.' }
    )
    expect(merged.status).toBe('withdrawn')
    expect(merged.source).toBe('openalex')
  })

  it('returns none safely for null/empty inputs and bare concern labels', () => {
    expect(parseCrossrefRetraction(null)).toEqual({ status: 'none', source: 'crossref' })
    expect(parseOpenAlexRetraction(undefined)).toEqual({ status: 'none', source: 'openalex' })
    expect(mergeRetractionSignals(null, undefined)).toEqual({ status: 'none', source: 'combined' })
    expect(
      parseCrossrefRetraction({
        'updated-by': [{ type: 'note', label: 'Author concern clarified', DOI: '10.1000/note' }]
      })
    ).toEqual({ status: 'none', source: 'crossref' })
  })
})
